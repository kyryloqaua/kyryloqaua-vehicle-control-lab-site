const main = document.querySelector('#main');
const sidebar = document.querySelector('#navigation');
const menuToggle = document.querySelector('#menu-toggle');
const searchDialog = document.querySelector('#search-dialog');
const siteQuery = document.querySelector('#site-query');
const searchResults = document.querySelector('#search-results');
const completionKey = 'control-atlas-completion-v1';

function savedProgress() {
  try {
    const ids = JSON.parse(localStorage.getItem(completionKey) || '[]');
    if (Array.isArray(ids)) return new Set(topics.filter(topic => ids.includes(topic.id)).map(topic => topic.id));
  } catch {}
  return new Set();
}

const completed = savedProgress();
const labParameters = { ...Plot.defaults };
const validLabViews = ['step', 'poles', 'bode', 'locus'];
let activePlot = 'step';
let labReadings = Plot.metrics(labParameters);
let renderVersion = 0;
let previousRoute = '';

const icon = name => `<span class="icon" aria-hidden="true">${name}</span>`;
const byId = id => topics.find(topic => topic.id === id);
const slug = term => term.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const searchText = value => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const labViews = {
  step: ['Step response', 'Time-domain response of the second-order model. The shaded area marks ±2% of the final value.'],
  poles: ['Pole map', 'The crosses mark pole locations. As damping increases, the complex pair meets on the real axis and splits into two real poles.'],
  bode: ['Bode plot', 'Magnitude and phase of the closed-loop model T(jω). To measure stability margins, you would instead plot the open-loop transfer.'],
  locus: ['Root locus', 'Mint lines show the positive-gain locus. Amber crosses show the poles at the selected gain K.'],
};

const navLink = (href, title, symbol, current, extra = '') =>
  `<a class="nav-link" href="#${href}" ${current ? 'aria-current="page"' : ''}>${icon(symbol)}<span>${title}</span>${extra}</a>`;

function renderNav(current) {
  document.querySelector('#nav-links').innerHTML = `
    <div class="nav-group overview-link">${navLink('overview', 'Overview', 'grid_view', current === 'overview')}</div>
    <div class="nav-group">
      <p class="nav-label">Learning path</p>
      ${topics.map(topic => navLink(topic.id, topic.title, topic.icon, current === topic.id,
        completed.has(topic.id) ? `<span class="nav-complete" title="Completed">${icon('check')}</span>` : '')).join('')}
    </div>
    <div class="nav-group">
      <p class="nav-label">Resources</p>
      ${navLink('lab', 'Simulation Lab', 'experiment', current === 'lab')}
      ${navLink('glossary', 'Glossary', 'book_2', current === 'glossary')}
      <a class="nav-link" href="../">${icon('experiment')}<span>Vehicle Dynamics Lab</span></a>
    </div>`;
  const count = completed.size;
  document.querySelector('#progress-count').textContent = `${count}/${topics.length}`;
  document.querySelector('#progress-bar').style.width = `${100 * count / topics.length}%`;
  document.querySelector('#progress-track').setAttribute('aria-valuenow', count);
  document.querySelector('#progress-note').textContent = `${count} of ${topics.length} topics complete`;
}

function renderBreadcrumb(page, title) {
  const overview = page === 'overview';
  document.querySelector('#breadcrumb').innerHTML = overview
    ? `<span class="crumb-root">Handbook</span>${icon('chevron_right')}<span aria-current="page">Overview</span>`
    : `<a href="#overview">Handbook</a>${icon('chevron_right')}<span aria-current="page">${title}</span>`;
  document.title = overview ? 'Control Atlas · Control System Design' : `${title} · Control Atlas`;
}

const buttons = {
  primary: (href, title, symbol = 'arrow_forward') => `<a class="button primary" href="#${href}">${title}${icon(symbol)}</a>`,
  secondary: (href, title, symbol = 'north_east') => `<a class="button secondary" href="#${href}">${icon(symbol)}${title}</a>`,
};

function thumbnail(topic) {
  return `<a class="topic-card ${topic.color}" href="#${topic.id}">
    <div class="card-graphic" aria-hidden="true">
      <span class="card-index">${topic.number}</span>
      <canvas data-plot="${topic.plot}" data-variant="thumb"></canvas>
    </div>
    <div class="card-body">
      <div class="card-title"><h3>${topic.title}</h3>${icon(completed.has(topic.id) ? 'check' : 'arrow_forward')}</div>
      <p>${topic.summary}</p>
    </div>
  </a>`;
}

function renderOverview() {
  const next = topics.find(topic => !completed.has(topic.id));
  const callToAction = next ? (completed.size ? 'Continue learning' : 'Start learning') : 'Revisit lessons';
  const nextRoute = next?.id || 'learning-path';
  main.innerHTML = `
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero-copy">
        <p class="eyebrow"><span class="small-line"></span>VISUAL STUDY GUIDE</p>
        <h1 id="hero-title">Control System<br> <em>Design</em></h1>
        <p class="hero-description">Build intuition for feedback, stability, and controller design with visual lessons and live simulations.</p>
        <div class="hero-actions">
          ${buttons.primary(nextRoute, callToAction)}
          ${buttons.secondary('lab', 'Open lab', 'experiment')}
        </div>
      </div>
      <figure class="hero-instrument">
        <div class="instrument-header"><span>${icon('show_chart')} Unit step response</span><span class="plot-status"><i></i> Underdamped</span></div>
        <canvas data-plot="step" data-variant="hero" role="img" aria-label="Unit step response with a 20.5% peak overshoot at 2.20 seconds, then decaying to one."></canvas>
        <figcaption class="instrument-footer">
          <span><i class="legend-line"></i> Response</span>
          <span><i class="legend-line dashed"></i> Reference</span>
          <span class="instrument-params">ζ = 0.45&nbsp; · &nbsp;ωₙ = 1.60 rad/s</span>
        </figcaption>
      </figure>
    </section>
    <section class="learning-path" id="learning-path" aria-labelledby="path-title" tabindex="-1">
      <div class="section-header">
        <div><h2 id="path-title">Learning path</h2><p>From modeling a plant to tuning a controller.</p></div>
        <span class="section-count">${topics.length} TOPICS</span>
      </div>
      <div class="topics-grid">${topics.map(thumbnail).join('')}</div>
    </section>
    <footer class="page-footer">
      <span class="footer-brand">Control<span>Atlas</span></span>
      <a href="#glossary">Browse definitions ${icon('arrow_forward')}</a>
    </footer>`;
}

function renderTopic(topic) {
  const index = topics.indexOf(topic);
  const next = topics[index + 1];
  const previous = topics[index - 1];
  const isComplete = completed.has(topic.id);
  main.innerHTML = `
    <article class="lesson">
      <header class="page-heading">
        <p class="eyebrow"><span class="small-line"></span>TOPIC ${topic.number} <span class="eyebrow-divider">/</span> ${topic.minutes} MIN READ</p>
        <h1>${topic.title}</h1>
        <p>${topic.intro}</p>
      </header>
      <figure class="detail-figure ${topic.color}">
        <div class="instrument-header"><span>${icon(topic.icon)} ${topic.figure}</span></div>
        <canvas data-plot="${topic.plot}" role="img" aria-label="${topic.figure}. ${topic.caption}"></canvas>
        <figcaption>${topic.caption}</figcaption>
      </figure>
      <div class="lesson-content">
        <div>
          <section class="concepts">
            ${topic.sections.map(([title, description]) => `<div><h2>${title}</h2><p>${description}</p></div>`).join('')}
          </section>
          <section class="info-card example">
            <h2><span class="card-heading-icon">${icon('lightbulb')}</span> Worked example</h2>
            <h3>${topic.example.title}</h3><p>${topic.example.text}</p>
          </section>
          <section class="info-card quiz" aria-labelledby="quiz-heading">
            <h2 id="quiz-heading">Quick check</h2>
            <form id="quiz-form">
              <fieldset>
                <legend>${topic.quiz.question}</legend>
                ${topic.quiz.choices.map((choice, i) => `<label class="quiz-choice"><input type="radio" name="answer" value="${i}" required><span>${choice}</span></label>`).join('')}
              </fieldset>
              <button class="button secondary" type="submit">Check answer</button><p id="quiz-result" role="status" hidden></p>
            </form>
          </section>
        </div>
        <aside class="lesson-aside">
          <section class="info-card equation">
            <h2>Key equation</h2>
            <p class="formula">${topic.formula}</p><p>${topic.formulaLabel}</p>
          </section>
          <section class="info-card terms">
            <h2>Key terms</h2>
            ${topic.terms.map(term => `<a href="#glossary/${slug(term)}">${term}${icon('north_east')}</a>`).join('')}
          </section>
          ${topic.lab ? `<a class="info-card lesson-lab-link" href="#lab/${topic.lab}"><div>${icon('experiment')} <strong>Try it in the lab</strong></div>${icon('arrow_forward')}</a>` : ''}
        </aside>
      </div>
      <nav class="lesson-pagination" aria-label="Lesson navigation">
        <a class="button secondary" href="#${previous?.id || 'learning-path'}">${icon('arrow_back')}${previous ? 'Previous topic' : 'Learning path'}</a>
        <button class="button ${isComplete ? 'secondary finished' : 'primary'}" id="complete-lesson" type="button" aria-pressed="${isComplete}">${icon('check')}${isComplete ? 'Completed' : 'Mark complete'}</button>
        <a class="button secondary" href="#${next?.id || 'learning-path'}">${next ? 'Next topic' : 'Learning path'}${icon('arrow_forward')}</a>
      </nav>
    </article>`;
  const quizForm = document.querySelector('#quiz-form');
  const quizResult = document.querySelector('#quiz-result');
  quizForm.addEventListener('submit', event => {
    event.preventDefault();
    const correct = Number(new FormData(quizForm).get('answer')) === topic.quiz.answer;
    quizResult.hidden = false;
    quizResult.className = correct ? 'answer-correct' : 'answer-retry';
    quizResult.textContent = correct ? `Correct. ${topic.quiz.explanation}` : 'Try again. Revisit the concept above and choose another answer.';
  });
  quizForm.addEventListener('change', () => { quizResult.hidden = true; });
  document.querySelector('#complete-lesson').addEventListener('click', event => {
    const button = event.currentTarget;
    const done = !completed.has(topic.id);
    if (done) completed.add(topic.id);
    else completed.delete(topic.id);
    try { localStorage.setItem(completionKey, JSON.stringify([...completed])); } catch {}
    button.setAttribute('aria-pressed', done);
    button.className = `button ${done ? 'secondary finished' : 'primary'}`;
    button.innerHTML = `${icon('check')}${done ? 'Completed' : 'Mark complete'}`;
    renderNav(topic.id);
  });
}

const formatParameter = {
  damping: n => n.toFixed(2),
  frequency: n => `${n.toFixed(2)} rad/s`,
  gain: n => n.toFixed(1),
};

function slider(key, label, min, max, step, hint) {
  return `<div class="parameter">
    <div class="parameter-top"><label for="${key}">${label}</label><output for="${key}" id="${key}-value">${formatParameter[key](labParameters[key])}</output></div>
    <input type="range" min="${min}" max="${max}" step="${step}" value="${labParameters[key]}" id="${key}" data-parameter="${key}" aria-describedby="${key}-hint">
    <p id="${key}-hint">${hint}</p>
  </div>`;
}

function renderLab(subroute) {
  activePlot = validLabViews.includes(subroute) ? subroute : 'step';
  const isLocus = activePlot === 'locus';
  main.innerHTML = `
    <section class="lab">
      <header class="page-heading">
        <p class="eyebrow"><span class="small-line"></span>INTERACTIVE SIMULATION</p>
        <h1>Simulation Lab</h1>
        <p>Change a parameter and compare what you see in the time domain, frequency domain, and s-plane.</p>
      </header>
      <div class="lab-layout">
        <section class="lab-display">
          <nav class="view-options" aria-label="Plot view">
            ${Object.entries(labViews).map(([key, [title]]) => `<a href="#lab/${key}" ${activePlot === key ? 'aria-current="page"' : ''}>${title}</a>`).join('')}
          </nav>
          <figure class="detail-figure lab-figure">
            <div class="instrument-header"><span>${icon(isLocus ? 'shuffle' : 'show_chart')} ${labViews[activePlot][0]}</span><span class="plot-status" id="system-status"></span></div>
            <canvas id="lab-plot" data-plot="${activePlot}" role="img" aria-label="${labViews[activePlot][0]}"></canvas>
            <figcaption>${labViews[activePlot][1]}</figcaption>
          </figure>
        </section>
        <aside class="info-card parameter-panel">
          <div class="parameters-heading"><h2>Parameters</h2><button class="icon-button" id="reset-lab" type="button" aria-label="Reset parameters" title="Reset parameters">${icon('restart_alt')}</button></div>
          ${isLocus ? slider('gain', 'Loop gain K', 1, 20, 0.1, 'Move through K = 4 to see where the real poles meet.')
            : slider('damping', 'Damping ratio ζ', 0.1, 1.6, 0.01, 'Higher ζ reduces overshoot. Try crossing ζ = 1.') +
              slider('frequency', 'Natural frequency ωₙ', 0.5, 4, 0.05, 'Higher ωₙ speeds up the response at fixed ζ.')}
          <div class="parameter-model"><span>${isLocus ? 'OPEN-LOOP MODEL' : 'CLOSED-LOOP MODEL'}</span><p class="formula">${isLocus ? 'L(s) = K / [s(s + 4)]' : 'T(s) = ωₙ² / (s² + 2ζωₙs + ωₙ²)'}</p></div>
        </aside>
      </div>
      <section aria-label="Model readouts" class="metrics" id="metrics"></section>
    </section>`;
  main.querySelectorAll('[data-parameter]').forEach(input => {
    input.addEventListener('input', () => {
      labParameters[input.dataset.parameter] = input.valueAsNumber;
      updateLab();
    });
  });
  document.querySelector('#reset-lab').addEventListener('click', () => {
    main.querySelectorAll('[data-parameter]').forEach(input => { labParameters[input.dataset.parameter] = Plot.defaults[input.dataset.parameter]; });
    updateLab();
  });
  updateLab();
}

function updateLab() {
  const isLocus = activePlot === 'locus';
  const actual = isLocus ? { damping: 2 / Math.sqrt(labParameters.gain), frequency: Math.sqrt(labParameters.gain) } : labParameters;
  labReadings = Plot.metrics(actual);
  const { overshoot, settling, rise } = labReadings;
  const plotCanvas = document.querySelector('#lab-plot');
  if (!plotCanvas) return;
  main.querySelectorAll('[data-parameter]').forEach(input => {
    const key = input.dataset.parameter;
    const ratio = 100 * (labParameters[key] - Number(input.min)) / (Number(input.max) - Number(input.min));
    input.value = labParameters[key];
    input.style.setProperty('--filled', `${ratio}%`);
    input.setAttribute('aria-valuetext', formatParameter[key](labParameters[key]));
    document.querySelector(`#${key}-value`).textContent = formatParameter[key](labParameters[key]);
  });
  const mode = actual.damping < 1 ? 'Underdamped' : actual.damping > 1 ? 'Overdamped' : 'Critically damped';
  document.querySelector('#system-status').innerHTML = `<i></i> ${mode}`;
  const formatReal = n => n.toFixed(2).replace('-', '−');
  const poleText = Plot.poles(actual).map(([re, im]) => `${formatReal(re)}${im ? ` ${im > 0 ? '+' : '−'} j${Math.abs(im).toFixed(2)}` : ''}`).join(' and ');
  const overshootReading = ['Overshoot', `${overshoot.toFixed(1)}%`];
  const settlingReading = ['Settling time (2%)', `${settling.toFixed(2)} s`];
  const polesReading = ['Closed-loop poles', poleText];
  const readings = {
    step: [overshootReading, ['Rise time (10–90%)', `${rise.toFixed(2)} s`], settlingReading],
    poles: [polesReading, overshootReading, settlingReading],
    locus: [polesReading, ['Damping ratio', actual.damping.toFixed(2)], ['Natural frequency', `${actual.frequency.toFixed(2)} rad/s`]],
  };
  if (activePlot === 'bode') {
    const { bandwidth, peakMagnitude } = Plot.frequencyMetrics(actual);
    readings.bode = [['Bandwidth (−3 dB)', `${bandwidth.toFixed(2)} rad/s`], ['DC gain', '0.00 dB'], ['Peak magnitude', `${peakMagnitude.toFixed(2)} dB`]];
  }
  document.querySelector('#metrics').innerHTML = readings[activePlot].map(([label, value]) => `<div class="info-card metric"><span>${label}</span><strong>${value}</strong></div>`).join('');
  plotCanvas.setAttribute('aria-label', `${labViews[activePlot][0]}. ${mode}. Poles: ${poleText}. Overshoot: ${overshoot.toFixed(1)} percent.`);
  Plot.draw(plotCanvas, activePlot, labParameters, 'detail', labReadings);
}

function renderGlossary(subroute) {
  const selected = glossary.find(([term]) => slug(term) === subroute);
  main.innerHTML = `
    <section class="glossary">
      <header class="page-heading"><p class="eyebrow"><span class="small-line"></span>REFERENCE</p><h1>Glossary</h1><p>Look up common control system design terms and see where they’re used.</p></header>
      <div class="glossary-search"><label class="visually-hidden" for="glossary-query">Filter definitions</label>${icon('search')}<input type="search" id="glossary-query" placeholder="Filter definitions…"><span id="term-count" role="status"></span></div>
      <section class="glossary-grid" id="definitions" aria-label="Definitions"></section>
      <footer class="page-footer glossary-sources"><span>Further reading</span><a href="https://ocw.mit.edu/courses/16-30-feedback-control-systems-fall-2010/" target="_blank" rel="noreferrer">MIT Feedback Control Systems ${icon('north_east')}</a><a href="https://fbsbook.org/" target="_blank" rel="noreferrer">Feedback Systems ${icon('north_east')}</a></footer>
    </section>`;
  const query = document.querySelector('#glossary-query');
  const definitions = document.querySelector('#definitions');
  function filterDefinitions() {
    const words = searchText(query.value).split(' ').filter(Boolean);
    const matches = glossary.filter(([name, description]) => words.every(word => searchText(name + ' ' + description).includes(word)));
    document.querySelector('#term-count').textContent = `${matches.length} ${matches.length === 1 ? 'term' : 'terms'}`;
    definitions.innerHTML = matches.length ? matches.map(([term, definition, topic]) => `
      <article class="info-card definition ${selected?.[0] === term ? 'highlighted' : ''}" id="term-${slug(term)}" tabindex="-1">
        <h2>${term}</h2><p>${definition}</p><a href="#${topic}">${byId(topic).title}${icon('arrow_forward')}</a>
      </article>`).join('') : '<p class="empty-state">No terms match your search.</p>';
  }
  query.addEventListener('input', filterDefinitions);
  filterDefinitions();
}

function setMenu(open, returnFocus = false) {
  document.body.classList.toggle('menu-open', open);
  document.querySelector('.main-shell').inert = open;
  menuToggle.setAttribute('aria-expanded', open);
  menuToggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
  if (open) sidebar.querySelector('a[aria-current]')?.focus();
  if (!open && returnFocus) menuToggle.focus();
}

function paintAll() {
  main.querySelectorAll('canvas[data-plot]').forEach(canvas => {
    const params = canvas.id === 'lab-plot' ? labParameters : Plot.defaults;
    const readings = canvas.id === 'lab-plot' ? labReadings : undefined;
    Plot.draw(canvas, canvas.dataset.plot, params, canvas.dataset.variant, readings);
  });
}

const resizeObserver = new ResizeObserver(paintAll);
resizeObserver.observe(main);

function displayRoute(initial = false) {
  const [requested, subroute] = location.hash.slice(1).split('/');
  const topic = byId(requested);
  const path = topic || ['lab', 'glossary'].includes(requested) ? requested : 'overview';
  const sameLab = previousRoute === 'lab' && path === 'lab';
  const selectedView = sameLab && document.activeElement?.closest('.view-options');
  if (topic) renderTopic(topic);
  else if (path === 'lab') renderLab(subroute);
  else if (path === 'glossary') renderGlossary(subroute);
  else renderOverview();
  renderNav(path);
  renderBreadcrumb(path, topic?.title || (path === 'lab' ? 'Simulation Lab' : path === 'glossary' ? 'Glossary' : 'Overview'));
  setMenu(false);
  if (!sameLab) window.scrollTo(0, 0);
  const version = ++renderVersion;
  requestAnimationFrame(() => {
    if (version !== renderVersion) return;
    paintAll();
    const target = requested === 'learning-path' ? document.querySelector('#learning-path') :
      path === 'glossary' && subroute ? document.getElementById(`term-${subroute}`) : null;
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    } else if (selectedView) {
      main.querySelector('.view-options a[aria-current]')?.focus({ preventScroll: true });
    } else if (!initial && !sameLab) {
      main.focus({ preventScroll: true });
    }
  });
  previousRoute = path;
}

const searchEntries = [
  ...topics.map(topic => ({ name: topic.title, summary: topic.summary, meta: 'Lesson', href: topic.id, symbol: topic.icon, keywords: topic.terms.join(' ') })),
  { name: 'Simulation Lab', summary: 'Explore step response, poles, frequency response, and root locus.', meta: 'Tool', href: 'lab', symbol: 'experiment', keywords: 'interactive sliders plot damping' },
  ...glossary.map(([name, summary, topic]) => ({ name, summary, meta: 'Definition', href: `glossary/${slug(name)}`, symbol: 'book_2', keywords: byId(topic).title })),
];

function renderSearch() {
  const query = searchText(siteQuery.value);
  const words = query.split(' ').filter(Boolean);
  const score = entry => {
    const heading = searchText(entry.name);
    const haystack = searchText(`${entry.name} ${entry.keywords} ${entry.summary}`);
    if (!words.every(word => haystack.includes(word))) return 0;
    return heading === query ? 4 : heading.startsWith(query) ? 3 : heading.includes(query) ? 2 : 1;
  };
  const matches = query ? searchEntries.map(entry => ({ entry, score: score(entry) })).filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score).slice(0, 12).map(match => match.entry) : searchEntries.slice(0, 7);
  searchResults.innerHTML = matches.length ? `<p class="search-list-label">${query ? 'SEARCH RESULTS' : 'JUMP TO'}</p>` + matches.map(entry =>
    `<a class="search-result" href="#${entry.href}">${icon(entry.symbol)}<span><strong>${entry.name}</strong><small>${entry.summary}</small></span><span class="search-meta">${entry.meta}</span></a>`).join('')
    : '<p class="empty-state" role="status">No results. Try a topic name or a definition.</p>';
}

function openSearch() {
  if (searchDialog.open) {
    siteQuery.focus();
    return;
  }
  renderSearch();
  searchDialog.showModal();
  siteQuery.focus();
  siteQuery.select();
}

document.querySelector('#search-open').addEventListener('click', openSearch);
siteQuery.addEventListener('input', renderSearch);
searchResults.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (link) searchDialog.close();
});
searchDialog.addEventListener('click', event => {
  if (event.target === searchDialog) {
    const { left, right, top, bottom } = searchDialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) searchDialog.close();
  }
});
searchDialog.addEventListener('keydown', event => {
  const items = [...searchResults.querySelectorAll('a')];
  const index = items.indexOf(document.activeElement);
  if (event.key === 'Enter' && document.activeElement === siteQuery) {
    event.preventDefault();
    items[0]?.click();
  }
  if (event.key === 'ArrowDown' && items.length) {
    event.preventDefault();
    items[(index + 1) % items.length].focus();
  }
  if (event.key === 'ArrowUp' && items.length) {
    event.preventDefault();
    (index < 0 ? items.at(-1) : index === 0 ? siteQuery : items[index - 1]).focus();
  }
});

document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault();
    openSearch();
  }
  if (event.key === 'Escape' && !searchDialog.open && document.body.classList.contains('menu-open')) setMenu(false, true);
});
menuToggle.addEventListener('click', () => setMenu(menuToggle.getAttribute('aria-expanded') !== 'true'));
document.querySelector('#nav-overlay').addEventListener('click', () => setMenu(false, true));
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  main.focus({ preventScroll: true });
  window.scrollTo(0, 0);
});
matchMedia('(max-width: 800px)').addEventListener('change', event => {
  if (!event.matches) setMenu(false);
});
sidebar.addEventListener('click', event => {
  if (event.target.closest('a') && menuToggle.getAttribute('aria-expanded') === 'true') setMenu(false, true);
});
window.addEventListener('hashchange', () => displayRoute());
document.querySelector('#shortcut').textContent = /Mac/.test(navigator.platform) ? '⌘ K' : 'Ctrl K';
Plot.logo(document.querySelector('#brand-drawing'));
displayRoute(true);
document.fonts.ready.then(paintAll);
