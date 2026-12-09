var d=`"""Continuous vehicle models and sampled-data controller comparisons."""
import math
import sys

import numpy as np
from pydantic import BaseModel, Field
from scipy import sparse
from scipy.integrate import solve_ivp
from scipy.interpolate import CubicSpline
from scipy.linalg import solve_discrete_are
from scipy.signal import cont2discrete

if sys.platform == "emscripten":
    from . import browser_solver as control
else:
    import control
    import osqp

DT = 0.05
FRONT = 1.2
REAR = 1.55
RATE_LIMIT = np.deg2rad(55)
CONTROLLERS = ("PID", "LQR", "MPC")


class VehicleSetup(BaseModel):
    path: str = "lane-change"
    points: list[tuple[float, float]] = Field(default_factory=list, max_length=12)
    mass: float = Field(1500, ge=900, le=2400)
    speed: float = Field(15, ge=6, le=28)
    stiffness: float = Field(78, ge=45, le=115)
    steering: float = Field(22, ge=6, le=35)
    latency: int = Field(0, ge=0, le=300)
    wind: float = Field(0, ge=0, le=900)
    cgShift: float = Field(0, ge=-0.35, le=0.35)
    kp: float = Field(0.16, ge=0, le=0.5)
    ki: float = Field(0.025, ge=0, le=0.12)
    kd: float = Field(0.14, ge=0, le=0.4)
    lqr_weight: float = Field(4, ge=0.5, le=16)
    mpc_weight: float = Field(8, ge=0.5, le=16)


class PIDSetup(BaseModel):
    kp: float = Field(4, ge=0, le=12)
    ki: float = Field(0.5, ge=0, le=8)
    kd: float = Field(2, ge=0, le=8)
    damping: float = Field(0.35, ge=0.1, le=1.5)


class PitchSetup(BaseModel):
    command: float = Field(5, ge=2, le=12)
    effectiveness: float = Field(1, ge=0.5, le=1.5)
    design: str = "LQR"


def axle_distances(setup):
    return FRONT - setup.cgShift, REAR + setup.cgShift


def dynamics(setup):
    """Path-relative state x = [e_y, e_heading, v_y, yaw rate]."""
    mass, speed = setup.mass, setup.speed
    cf = setup.stiffness * 1000
    cr = cf * 1.10
    inertia = mass * 1.28**2
    front, rear = axle_distances(setup)
    lateral = cr * rear - cf * front
    a = np.array([
        [0, speed, 1, 0],
        [0, 0, 0, 1],
        [0, 0, -(cf + cr) / (mass * speed), lateral / (mass * speed) - speed],
        [0, 0, lateral / (inertia * speed), -(cf * front**2 + cr * rear**2) / (inertia * speed)],
    ])
    b = np.array([[0], [0], [cf / mass], [cf * front / inertia]])
    curvature = np.array([[0], [-speed], [0], [0]])
    wind = np.array([[0], [0], [1 / mass], [0]])
    c = np.eye(4)[:2]
    return a, b, curvature, wind, c


def route_samples(setup):
    if setup.path == "custom":
        points = np.asarray(setup.points)
        if points.ndim != 2 or len(points) < 2 or not np.all(np.isfinite(points)):
            raise ValueError("Add at least two finite waypoints.")
        if np.any(np.diff(points[:, 0]) < 8):
            raise ValueError("Place waypoints from left to right, at least 8 m apart.")
        if points[0, 0] < 0 or points[-1, 0] > 160 or np.max(np.abs(points[:, 1])) > 12:
            raise ValueError("Keep waypoints inside the drawing area.")
        if points[-1, 0] - points[0, 0] < 40:
            raise ValueError("Extend the route to at least 40 m.")
    elif setup.path == "s-curve":
        points = np.array([[0, 0], [16, 0], [38, 3.8], [63, 3.8], [89, -3.4], [113, -3.4], [140, 0]])
    elif setup.path == "lane-change":
        points = np.array([[0, -2.2], [20, -2.2], [37, -1.4], [58, 2.2], [80, 2.2], [111, 2.2], [140, 2.2]])
    else:
        raise ValueError("Choose a lane change, S-curve, or custom path.")

    curve = CubicSpline(points[:, 0], points[:, 1], bc_type="clamped")
    dense_x = np.linspace(points[0, 0], points[-1, 0], 1401)
    dense_y = curve(dense_x)
    distances = np.concatenate(([0], np.cumsum(np.hypot(np.diff(dense_x), np.diff(dense_y)))))
    time = np.arange(0, distances[-1] / setup.speed + 1e-9, DT)
    x = np.interp(time * setup.speed, distances, dense_x)
    slope = curve(x, 1)
    heading = np.arctan(slope)
    curvature = curve(x, 2) / (1 + slope**2)**1.5
    return time, x, curve(x), heading, curvature, distances[-1], points


def mpc_solver(a, b, q, r, limit, horizon=16):
    """Condense the linear MPC problem into a constrained steering optimization."""
    nx = a.shape[0]
    prediction = np.zeros((nx * horizon, horizon))
    for row in range(horizon):
        for col in range(row + 1):
            prediction[nx * row:nx * (row + 1), col] = (np.linalg.matrix_power(a, row - col) @ b).ravel()
    terminal = solve_discrete_are(a, b, q, [[r]])
    weights = sparse.block_diag([q] * (horizon - 1) + [terminal]).toarray()
    linear_map = prediction.T @ weights
    hessian = 2 * (linear_map @ prediction + r * np.eye(horizon))
    differences = np.eye(horizon) - np.eye(horizon, k=-1)
    rate = RATE_LIMIT * DT
    if sys.platform == "emscripten":
        solve = control.steering_optimizer(hessian, differences, limit, rate)
    else:
        solve = osqp_steering_optimizer(hessian, differences, limit, rate)

    def steering(state, disturbance, curvature, applied):
        predicted = []
        for k in range(horizon):
            state = a @ state + disturbance * curvature[k]
            predicted.append(state)
        return solve(2 * linear_map @ np.concatenate(predicted), applied)

    return steering, horizon


def osqp_steering_optimizer(hessian, differences, limit, rate):
    horizon = len(hessian)
    constraints = sparse.csc_matrix(np.vstack((np.eye(horizon), differences)))
    lower = np.concatenate((np.full(horizon, -limit), np.full(horizon, -rate)))
    upper = -lower
    solver = osqp.OSQP()
    solver.setup(P=sparse.csc_matrix(np.triu(hessian)), q=np.zeros(horizon), A=constraints,
                 l=lower, u=upper, verbose=False, eps_abs=1e-5, eps_rel=1e-5)

    def solve(gradient, applied):
        lower[horizon] = applied - rate
        upper[horizon] = applied + rate
        solver.update(q=gradient, l=lower, u=upper)
        result = solver.solve(raise_error=False)
        if result.info.status_val not in (1, 2):
            raise ValueError("The MPC optimization did not converge for these settings.")
        return result.x[0]

    return solve


def number_list(values):
    return np.round(values, 6).tolist()


def inspect(a, b, c, gain=None):
    eig = lambda matrix: [{"real": round(v.real, 5), "imag": round(v.imag, 5)} for v in np.linalg.eigvals(matrix)]
    data = {
        "A": number_list(a), "B": number_list(b), "C": number_list(c),
        "D": number_list(np.zeros((c.shape[0], b.shape[1]))),
        "openLoop": eig(a), "controllability": int(np.linalg.matrix_rank(control.ctrb(a, b))),
        "observability": int(np.linalg.matrix_rank(control.obsv(a, c))),
    }
    if gain is not None:
        data.update(K=number_list(gain), closedLoop=eig(a - b @ gain))
    return data


def vehicle_model(setup):
    a, b, _, _, c = dynamics(setup)
    front, rear = axle_distances(setup)
    cf = setup.stiffness * 1000
    cr = 1.1 * cf
    return {
        "matrix": inspect(a, b, c),
        "front": front, "rear": rear, "frontLoad": rear / (front + rear),
        "inertia": setup.mass * 1.28**2,
        "understeer": setup.mass / (front + rear) * (rear / cf - front / cr),
    }


def vehicle_simulation(setup):
    time, ref_x, ref_y, ref_heading, curvature, length, points = route_samples(setup)
    a, b, e, w, c = dynamics(setup)
    ad, inputs, *_ = cont2discrete((a, np.hstack((b, e, w)), np.eye(4), np.zeros((4, 3))), DT)
    bd, ed, wd = inputs[:, 0], inputs[:, 1], inputs[:, 2]
    q = np.diag([setup.lqr_weight, 7, 0.12, 0.2])
    gain, _, eigenvalues = control.dlqr(ad, inputs[:, :1], q, [[90]])
    limit = np.deg2rad(setup.steering)
    calculate_mpc, horizon = mpc_solver(ad, inputs[:, :1], np.diag([setup.mpc_weight, 7, 0.12, 0.2]), 90, limit)
    padded_curvature = np.pad(curvature, (0, horizon), mode="edge")
    # Equilibrium lateral velocity and steering per unit path curvature.
    eq_vy, eq_steer = np.linalg.solve(np.column_stack((a[2:, 2], b[2:, 0])), -a[2:, 3] * setup.speed)
    delay_steps = round(setup.latency / (1000 * DT))
    results = {}
    front, rear = axle_distances(setup)

    for controller in CONTROLLERS:
        states = np.zeros((len(time), 4))
        states[0] = [0.72, np.deg2rad(1.4), 0, 0]
        steering = np.zeros(len(time))
        integral = 0
        applied = 0
        for i, t in enumerate(time[:-1]):
            measured = states[max(0, i - delay_steps)]
            kappa = curvature[i]
            feedforward = eq_steer * kappa
            if controller == "PID":
                error = measured[0]
                error_rate = setup.speed * measured[1] + measured[2]
                target = feedforward - setup.kp * error - setup.ki * integral - setup.kd * error_rate
            elif controller == "LQR":
                equilibrium = np.array([0, -eq_vy * kappa / setup.speed, eq_vy * kappa, setup.speed * kappa])
                target = feedforward - (gain @ (measured - equilibrium)).item()
            else:
                target = calculate_mpc(measured, ed, padded_curvature[i:i + horizon], applied)
            bounded = float(np.clip(target, -limit, limit))
            following = float(np.clip(bounded, applied - RATE_LIMIT * DT, applied + RATE_LIMIT * DT))
            if controller == "PID" and (abs(target - following) < 1e-8 or (target - following) * error > 0):
                integral += error * DT
            applied = following
            steering[i] = applied
            duration = max(time[-1] * 0.18, DT)
            gust_progress = (t - time[-1] * 0.4) / duration
            wind = setup.wind * math.sin(math.pi * gust_progress)**2 if 0 < gust_progress < 1 else 0
            states[i + 1] = ad @ states[i] + bd * applied + ed * kappa + wd * wind
        steering[-1] = applied
        ey = states[:, 0]
        front_slip = steering - (states[:, 2] + front * states[:, 3]) / setup.speed
        rear_slip = -(states[:, 2] - rear * states[:, 3]) / setup.speed
        max_slip = float(np.rad2deg(np.max(np.abs([front_slip, rear_slip]))))
        results[controller] = {
            "x": number_list(ref_x - ey * np.sin(ref_heading)),
            "y": number_list(ref_y + ey * np.cos(ref_heading)),
            "yaw": number_list(ref_heading + states[:, 1]),
            "error": number_list(ey), "steering": number_list(np.rad2deg(steering)),
            "yawRate": number_list(np.rad2deg(states[:, 3])),
            "metrics": {
                "rms": float(np.sqrt(np.mean(ey**2))), "peak": float(np.max(np.abs(ey))),
                "effort": float(np.sqrt(np.mean(np.rad2deg(steering)**2))),
                "maxSlip": max_slip, "limited": float(100 * np.mean(np.abs(steering) >= limit - 1e-6)),
            },
        }
    matrix = inspect(a, b, c)
    matrix["Ad"] = number_list(ad)
    matrix["Bd"] = number_list(inputs[:, :1])
    matrix["K"] = number_list(gain)
    matrix["discreteClosedLoop"] = [{"real": round(v.real, 5), "imag": round(v.imag, 5)} for v in eigenvalues]
    return {
        "time": number_list(time), "length": float(length),
        "reference": {"x": number_list(ref_x), "y": number_list(ref_y)},
        "points": number_list(points), "runs": results, "matrix": matrix, "delay": delay_steps * 50,
    }


def pitch_simulation(setup):
    a = np.array([[-0.85, 1, 0], [-8, -2.1, 0], [0, 1, 0]])
    b = np.array([[-0.12], [-13], [0]]) * setup.effectiveness
    c = np.eye(3)[[2]]
    if setup.design == "LQR":
        gain, *_ = control.lqr(a, b, np.diag([1.5, 0.7, 22]), [[1]])
    elif setup.design == "Pole placement":
        gain = control.place(a, b, [-2.4 + 1.2j, -2.4 - 1.2j, -1.9])
    else:
        raise ValueError("Choose LQR or pole placement.")
    target = np.deg2rad(setup.command)
    reference = np.array([0, 0, target])

    def ode(_, state):
        command = -(gain @ (state - reference)).item()
        return a @ state + b[:, 0] * np.clip(command, -np.deg2rad(20), np.deg2rad(20))

    t = np.linspace(0, 8, 241)
    _, rate, pitch = solve_ivp(ode, [0, 8], [0, 0, 0], t_eval=t, rtol=1e-8, atol=1e-10).y
    return {"time": number_list(t), "pitch": number_list(np.rad2deg(pitch)), "rate": number_list(np.rad2deg(rate)),
            "target": setup.command, "matrix": inspect(a, b, c, gain)}


def pid_simulation(setup):
    wn = 1.2
    tau = 0.08
    horizon = 12

    def ode(_, state):
        output, velocity, integral, filtered_rate = state
        error = 1 - output
        raw = setup.kp * error + setup.ki * integral - setup.kd * filtered_rate
        effort = np.clip(raw, -5, 5)
        accumulation = error if (raw - effort) * error <= 0 else 0
        return [velocity, wn**2 * (effort - output) - 2 * setup.damping * wn * velocity,
                accumulation, (velocity - filtered_rate) / tau]

    t = np.linspace(0, horizon, 361)
    y = solve_ivp(ode, [0, horizon], [0, 0, 0, 0], t_eval=t, rtol=1e-7, atol=1e-9).y[0]
    return {"time": number_list(t), "response": number_list(y), "overshoot": max(0, float((np.max(y) - 1) * 100)),
            "finalError": float(abs(1 - y[-1]) * 100)}
`,c=`"""SciPy control and constrained QP routines for the WebAssembly runtime."""

import numpy as np
from scipy.linalg import solve_continuous_are, solve_discrete_are
from scipy.optimize import Bounds, LinearConstraint, minimize
from scipy.signal import place_poles


def ctrb(a, b):
    return np.hstack([np.linalg.matrix_power(a, k) @ b for k in range(len(a))])


def obsv(a, c):
    return np.vstack([c @ np.linalg.matrix_power(a, k) for k in range(len(a))])


def place(a, b, poles):
    return place_poles(a, b, poles).gain_matrix


def lqr(a, b, q, r):
    riccati = solve_continuous_are(a, b, q, r)
    gain = np.linalg.solve(r, b.T @ riccati)
    return gain, riccati, np.linalg.eigvals(a - b @ gain)


def dlqr(a, b, q, r):
    riccati = solve_discrete_are(a, b, q, r)
    gain = np.linalg.solve(r + b.T @ riccati @ b, b.T @ riccati @ a)
    return gain, riccati, np.linalg.eigvals(a - b @ gain)


def steering_optimizer(hessian, differences, limit, rate):
    """Solve the same finite-horizon, rate-constrained QP as the server."""
    horizon = len(hessian)
    bounds = Bounds(-limit, limit)
    lower_rate = np.full(horizon, -rate)
    upper_rate = np.full(horizon, rate)
    # Scaling improves termination tolerances without changing the minimizer.
    scale = float(np.max(np.diag(hessian)))
    quadratic = (hessian + hessian.T) / (2 * scale)
    previous = None

    def solve(gradient, applied):
        nonlocal previous
        linear = gradient / scale
        lower_rate[0] = applied - rate
        upper_rate[0] = applied + rate
        rate_constraint = LinearConstraint(differences, lower_rate, upper_rate)

        def objective(x):
            return 0.5 * x @ quadratic @ x + linear @ x

        def derivative(x):
            return quadratic @ x + linear

        initial = np.full(horizon, applied) if previous is None else np.r_[previous[1:], previous[-1]]
        result = minimize(
            objective, initial, jac=derivative, method="SLSQP", bounds=bounds,
            constraints=[rate_constraint], options={"ftol": 1e-11, "maxiter": 100},
        )
        steps = differences @ result.x
        if (
            not result.success or not np.all(np.isfinite(result.x))
            or np.max(np.abs(result.x)) > limit + 1e-7
            or np.any(steps < lower_rate - 1e-7) or np.any(steps > upper_rate + 1e-7)
        ):
            raise ValueError("The MPC optimization did not converge for these settings.")
        previous = result.x
        return result.x[0]

    return solve
`,u=`"""Lateral-directional dynamics about the published Boeing 747 approach trim."""
import numpy as np
from pydantic import BaseModel, Field
from scipy.signal import cont2discrete

from .engineering import inspect, number_list

FOOT = 0.3048
POUND_FORCE = 4.4482216152605
GRAVITY = 9.80665
SLUG_FT_SQUARED = POUND_FORCE * FOOT

# Flight condition 2, Cornell MAE 5070 Table 5.4 (Heffley & Jewell, NASA CR-2144).
SPEED = 165 * 1852 / 3600
AREA = 5500 * FOOT**2
SPAN = 195.68 * FOOT
DENSITY = 1.225
MASS = 564032 * POUND_FORCE / GRAVITY
IXX = 14.3e6 * SLUG_FT_SQUARED
IZZ = 45.3e6 * SLUG_FT_SQUARED
IXZ = -2.23e6 * SLUG_FT_SQUARED
DYNAMIC_PRESSURE = 0.5 * DENSITY * SPEED**2

DERIVATIVES = {
    "beta": [-0.960, -0.221, 0.150],
    "rollRate": [0, -0.450, -0.121],
    "yawRate": [0, 0.101, -0.300],
    "aileron": [0, 0.0461, 0.0064],
    "rudder": [0.175, 0.007, -0.109],
}


class FlightSetup(BaseModel):
    rollInertia: int = Field(100, ge=60, le=150)
    yawInertia: int = Field(100, ge=60, le=150)
    yawStability: int = Field(100, ge=45, le=150)
    dihedralEffect: int = Field(100, ge=15, le=150)
    excitation: str = "dutch"
    yawDamper: float = Field(0, ge=0, le=0.8)


def lateral_model(setup):
    """State [β, p, r, φ] and input [δa, δr], with angles in radians."""
    side_force_scale = DYNAMIC_PRESSURE * AREA
    moment_scale = side_force_scale * SPAN
    normalized_rate = SPAN / (2 * SPEED)
    coeffs = np.array(list(DERIVATIVES.values()), dtype=float).T
    coeffs[1, 0] *= setup.dihedralEffect / 100
    coeffs[2, 0] *= setup.yawStability / 100
    dimensional = coeffs * np.array([[1], [normalized_rate], [normalized_rate], [1], [1]]).T
    dimensional *= np.array([[side_force_scale], [moment_scale], [moment_scale]])
    roll_inertia = IXX * setup.rollInertia / 100
    yaw_inertia = IZZ * setup.yawInertia / 100
    inertia = np.array([[roll_inertia, -IXZ], [-IXZ, yaw_inertia]])
    accel = np.linalg.solve(inertia, dimensional[1:])
    a = np.vstack((
        np.r_[dimensional[0, :3] / (MASS * SPEED) - [0, 0, 1], GRAVITY / SPEED],
        np.column_stack((accel[:, :3], np.zeros(2))),
        [0, 1, 0, 0],
    ))
    b = np.vstack((dimensional[0, 3:] / (MASS * SPEED), accel[:, 3:], [0, 0]))
    return a, b, inertia, coeffs


def identify_modes(values):
    real = sorted((i for i, value in enumerate(values) if abs(value.imag) < 1e-7), key=lambda i: values[i].real)
    oscillatory = [i for i, value in enumerate(values) if value.imag > 1e-7]
    if len(real) != 2 or len(oscillatory) != 1:
        raise ValueError("The selected model does not have the expected distinct lateral modes.")
    return {"dutch": oscillatory[0], "roll": real[0], "spiral": real[-1]}


def mode_summary(eigenvalue):
    sigma, omega = eigenvalue.real, abs(eigenvalue.imag)
    return {
        "real": float(sigma), "imag": float(omega),
        "period": float(2 * np.pi / omega) if omega > 1e-7 else None,
        "damping": float(-sigma / abs(eigenvalue)) if omega > 1e-7 else None,
        "halfTime": float(np.log(2) / abs(sigma)) if abs(sigma) > 1e-7 else None,
    }


def flight_experiment(setup):
    open_loop_a, b, inertia, coeffs = lateral_model(setup)
    a = open_loop_a.copy()
    a[:, 2] += b[:, 1] * setup.yawDamper
    values, vectors = np.linalg.eig(a)
    modes = identify_modes(values)
    durations = {"dutch": 25, "roll": 6, "spiral": 100, "rudder": 35, "aileron": 35}
    if setup.excitation not in durations:
        raise ValueError("Choose a natural mode, rudder pulse, or aileron pulse.")
    time = np.linspace(0, durations[setup.excitation], 501)
    if setup.excitation in modes:
        index = modes[setup.excitation]
        state_index = {"dutch": 0, "roll": 1, "spiral": 3}[setup.excitation]
        amplitude = np.deg2rad(5 if setup.excitation == "roll" else 2)
        vector = vectors[:, index] * (amplitude / vectors[state_index, index])
        response = (vector[:, None] * np.exp(values[index] * time)).real.T
    else:
        # Split the pulse and the free response at exactly 0.5 s.
        response = np.zeros((len(time), 4))
        input_index = 1 if setup.excitation == "rudder" else 0
        identity = np.eye(4)
        zero = np.zeros((4, 2))
        step = time[1] - time[0]
        ad, bd, *_ = cont2discrete((a, b, identity, zero), step)
        for i, start in enumerate(time[:-1]):
            stop = time[i + 1]
            if stop <= 0.5:
                response[i + 1] = ad @ response[i] + bd[:, input_index] * np.deg2rad(2)
            elif start < 0.5:
                pulse_a, pulse_b, *_ = cont2discrete((a, b, identity, zero), 0.5 - start)
                free_a, *_ = cont2discrete((a, b, identity, zero), stop - 0.5)
                response[i + 1] = free_a @ (pulse_a @ response[i] + pulse_b[:, input_index] * np.deg2rad(2))
            else:
                response[i + 1] = ad @ response[i]
    parameters = {
        "speed": SPEED, "area": AREA, "span": SPAN, "density": DENSITY, "mass": MASS,
        "pressure": DYNAMIC_PRESSURE, "Ixx": inertia[0, 0], "Izz": inertia[1, 1], "Ixz": IXZ,
        "sideBeta": DYNAMIC_PRESSURE * AREA * coeffs[0, 0],
        "rollBeta": DYNAMIC_PRESSURE * AREA * SPAN * coeffs[1, 0],
        "yawBeta": DYNAMIC_PRESSURE * AREA * SPAN * coeffs[2, 0],
    }
    return {
        "parameters": parameters, "matrix": inspect(open_loop_a, b, np.eye(4)),
        "activeA": number_list(a),
        "inertiaMatrix": number_list(inertia), "coefficients": number_list(coeffs.T),
        "modes": {key: mode_summary(values[index]) for key, index in modes.items()},
        "time": number_list(time), "response": number_list(np.rad2deg(response).T),
    }
`,m=`"""Translate browser worker messages to the shared engineering functions."""

import json

from .engineering import PIDSetup, PitchSetup, VehicleSetup, pid_simulation, pitch_simulation, vehicle_model, vehicle_simulation
from .flight_dynamics import FlightSetup, flight_experiment

EXPERIMENTS = {
    "trajectory": (VehicleSetup, vehicle_simulation),
    "vehicle-model": (VehicleSetup, vehicle_model),
    "pitch": (PitchSetup, pitch_simulation),
    "pid": (PIDSetup, pid_simulation),
    "lateral-flight": (FlightSetup, flight_experiment),
}


def dispatch(kind, data):
    try:
        settings, calculate = EXPERIMENTS[kind]
        result = calculate(settings.model_validate_json(data))
        return json.dumps({"data": result}, allow_nan=False)
    except (KeyError, ValueError, ArithmeticError) as error:
        return json.dumps({"error": str(error)})
`;const l=self,i=new Set;let p;async function f(t){const n=new URL("pyodide.mjs",t).href,{loadPyodide:a}=await import(n),r=await a({indexURL:t});await r.loadPackage(["numpy","scipy","pydantic"]),r.FS.mkdirTree("/vehicle-lab/server");const s={"engineering.py":d,"browser_solver.py":c,"flight_dynamics.py":u,"browser_entry.py":m};for(const[e,o]of Object.entries(s))r.FS.writeFile("/vehicle-lab/server/"+e,o);return r.runPython(`
import sys
sys.path.insert(0, '/vehicle-lab')
from server.browser_entry import dispatch
dispatch
`)}l.addEventListener("message",({data:t})=>{if(t.type==="cancel"){i.delete(t.id);return}const{id:n,kind:a,payload:r,runtimeBase:s}=t;i.add(n),p??=f(s).catch(e=>{throw p=void 0,console.error("Simulation runtime failed to initialize",e),new Error("The browser simulation engine could not load. Try running the experiment again.")}),p.then(e=>{if(!i.has(n))return;const o=JSON.parse(e(a,r));l.postMessage({id:n,...o})}).catch(e=>{i.has(n)&&l.postMessage({id:n,error:e instanceof Error?e.message:String(e)})}).finally(()=>{i.delete(n)})});
