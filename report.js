'use strict';

const byId = id => document.getElementById(id);
const data = window.BIKE_COUNTS;
const dayNames = { weekday: 'Weekday', weekend: 'Weekend' };
const days = Object.keys(dayNames);
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const dates = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const monthNames = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const labels = { overall: 'Overall', brooklyn: 'Brooklyn', manhattan: 'Manhattan', williamsburg: 'Williamsburg', queensboro: 'Queensboro' };
const palette = ['#eef4de', '#dcebc4', '#bddba5', '#90c485', '#58a66d', '#2a7d57', '#165441'];
const bins = () => selection.bridge === 'overall'
  ? [100, 300, 600, 1000, 1600, 2200] : [25, 75, 150, 250, 400, 550];
const minimumCoverage = 0.8;
const selection = { bridge: 'overall', direction: 'both', day: 'weekday', hour: 8, compareDay: 'weekday', month: 'all', view: 'average' };
const bridgeById = new Map((data?.bridges ?? []).map(bridge => [bridge.id, bridge]));
if (data?.bridges?.length) {
  bridgeById.set('overall', { id: 'overall', name: 'All four bridges', directions: data.bridges[0].directions });
}
const metricKey = (bridge, direction, day, hour) => [bridge, direction, day, hour].join('/');
const periodRows = { all: data?.hourly ?? [], ...data?.monthly };
const metrics = new Map(Object.entries(periodRows).map(([period, rows]) => [
  period, new Map(rows.map(row => [metricKey(row.bridge, row.direction, row.dayType, row.hour), row]))
]));
const metric = (bridge, direction, day, hour) => metrics.get(selection.month).get(metricKey(bridge, direction, day, hour));
const monthLabel = month => monthNames.format(new Date(month + '-01T00:00:00Z'));
const periodLabel = () => selection.month === 'all' ? 'All months' : monthLabel(selection.month);
const daysInPeriod = new Map();
for (const row of data?.coverage ?? []) {
  const key = row.date.slice(0, 7);
  if (!daysInPeriod.has(key)) daysInPeriod.set(key, new Set());
  daysInPeriod.get(key).add(row.date);
}

function element(tag, content, className) {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (className) node.className = className;
  return node;
}

function hourLabel(hour) {
  return String(hour).padStart(2, '0') + ':00';
}

function windowLabel(hour) {
  return hourLabel(hour) + '–' + hourLabel(hour + 1);
}

function format(value) {
  return value == null ? '—' : number.format(value);
}

function percent(value) {
  return value == null ? '—' : number.format(value * 100) + '%';
}

function available(row) {
  return row?.average != null && row.coverage >= minimumCoverage;
}

function color(value) {
  const index = bins().findIndex(limit => value < limit);
  return palette[index === -1 ? palette.length - 1 : index];
}

function filteredRows(bridge = selection.bridge, direction = selection.direction) {
  return days.flatMap(day => Array.from({ length: 24 }, (_, hour) => metric(bridge, direction, day, hour)).filter(Boolean));
}

function updatePressed(container, key, value) {
  for (const button of container.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset[key] === value));
  }
}

function makeBridgeButtons() {
  for (const [id, name] of Object.entries(labels)) {
    const tab = element('button', name);
    tab.type = 'button';
    tab.dataset.bridge = id;
    tab.addEventListener('click', () => chooseBridge(id));
    byId('bridge-control').append(tab);
    byId('plan-bridge').add(new Option(bridgeById.get(id).name, id));
    if (id === 'overall') continue;

    const marker = element('button', name, 'map-point');
    marker.type = 'button';
    marker.dataset.bridge = id;
    marker.setAttribute('aria-label', 'Explore ' + name + ' Bridge');
    marker.addEventListener('click', () => {
      chooseBridge(id);
      tab.focus({ preventScroll: true });
      byId('explore').scrollIntoView({ block: 'start' });
    });
    byId('map-points').append(marker);
  }
}

function setView(view, month = 'all') {
  selection.view = view;
  selection.month = month;
  for (const span of document.querySelectorAll('.selected-period')) {
    span.textContent = month === 'all' ? '' : ' in ' + periodLabel();
  }
  renderExplorer();
  renderComparison();
  renderRideIdeas();
}

function renderExplorer() {
  const timeline = selection.view === 'timeline';
  updatePressed(byId('view-control'), 'view', selection.view);
  byId('timeline-view').textContent = selection.view === 'month' ? '← Back to timeline' : 'Monthly timeline';
  byId('timeline-panel').hidden = !timeline;
  byId('hourly-panel').hidden = timeline;
  if (timeline) renderTimeline();
  else renderHeatmap();
}

// Compute the two scales once, independent of the active bridge and direction.
// A single bridge shares its scale with all other individual bridges.
const timelineSeries = new Map();
const timelineSteps = new Map();
for (const [id, bridge] of bridgeById) {
  const scope = id === 'overall' ? 'overall' : 'individual';
  const series = new Map();
  timelineSeries.set(id, series);
  for (const { id: direction } of bridge.directions) {
    const points = Object.keys(data.monthly).sort().map(month => {
      const rows = data.monthly[month].filter(row => row.bridge === id && row.direction === direction);
      const total = rows.reduce((sum, row) => sum + row.total, 0);
      const complete = rows.length === 48 && rows.every(row => row.n === row.expected);
      return { month, value: complete ? total / daysInPeriod.get(month).size : null };
    });
    series.set(direction, points);
    const max = Math.max(1, ...points.map(point => point.value));
    const unit = 10 ** Math.floor(Math.log10(max / 4));
    const step = Math.ceil(max / (4 * unit)) * unit;
    timelineSteps.set(scope, Math.max(timelineSteps.get(scope) ?? 0, step));
  }
}

function renderTimeline() {
  const { bridge, direction } = selection;
  const points = timelineSeries.get(bridge).get(direction);
  const step = timelineSteps.get(bridge === 'overall' ? 'overall' : 'individual');
  const ceiling = 4 * step;
  byId('timeline-title').textContent = bridgeById.get(bridge).name + ' · Average daily crossings';
  const plot = byId('timeline');
  const mobileScale = element('div', null, 'timeline-scale');
  mobileScale.setAttribute('aria-hidden', 'true');
  mobileScale.append(element('span', '0'), element('span', format(ceiling / 2)), element('span', format(ceiling)));
  const grid = element('div', null, 'timeline-grid');
  grid.setAttribute('aria-hidden', 'true');
  for (let i = 0; i <= 4; i++) {
    const tick = element('span', format(i * step));
    tick.style.bottom = (i * 25) + '%';
    grid.append(tick);
  }
  const bars = points.map(({ month, value }, index) => {
    const button = element('button', null, 'month-bar');
    button.type = 'button';
    button.dataset.month = month;
    const full = monthLabel(month);
    const label = element('span', full.slice(0, 3), 'bar-month');
    const year = month.slice(0, 4);
    label.append(element('small', year, index === 0 || month.endsWith('-01') ? 'year-start' : ''));
    const height = value == null ? 0 : value / ceiling * 100;
    const valueLabel = value == null ? '—' : format(Math.round(value));
    button.style.setProperty('--size', height + '%');
    button.setAttribute('aria-label', full + ', ' + (value == null ? 'incomplete data' : format(value) + ' average daily crossings') + '. Open hourly heatmap');
    button.append(label, element('span', null, 'bar-fill'), element('span', valueLabel, 'bar-value'));
    button.addEventListener('click', () => {
      setView('month', month);
      byId('chart-title').focus({ preventScroll: true });
      byId('view-control').scrollIntoView({ block: 'nearest' });
    });
    return button;
  });
  plot.replaceChildren(grid, mobileScale, ...bars);
}

function chooseBridge(id, day = selection.day, hour = selection.hour) {
  if (!bridgeById.has(id)) return;
  const directions = bridgeById.get(id).directions ?? [];
  selection.bridge = id;
  byId('plan-bridge').value = id;
  selection.day = day;
  selection.hour = hour;
  if (!directions.some(direction => direction.id === selection.direction)) selection.direction = 'both';
  updatePressed(byId('bridge-control'), 'bridge', id);
  updatePressed(byId('map-points'), 'bridge', id);
  const select = byId('direction-select');
  select.replaceChildren(...directions.map(direction => new Option(direction.label, direction.id)));
  select.value = selection.direction;
  byId('direction-control').hidden = directions.length < 2;
  renderMap();
  renderExplorer();
  renderRideIdeas();
}

function renderLegend() {
  const limits = bins();
  const steps = element('span', null, 'legend-steps');
  steps.setAttribute('aria-hidden', 'true');
  palette.forEach((value, index) => {
    const swatch = element('i', null, 'swatch');
    swatch.style.background = value;
    const lower = index === 0 ? 0 : limits[index - 1];
    swatch.title = index === limits.length ? lower + '+ crossings' : lower + ' to under ' + limits[index] + ' crossings';
    steps.append(swatch);
  });
  byId('legend').replaceChildren(element('span', '0'), steps, element('span', format(limits.at(-1)) + '+ crossings'));
}

function renderHeatmap() {
  renderLegend();
  const table = byId('heatmap');
  const head = table.createTHead();
  head.replaceChildren();
  const heading = head.insertRow();
  const dayHeader = element('th', 'Day type');
  dayHeader.scope = 'col';
  heading.append(dayHeader);
  for (let hour = 0; hour < 24; hour++) {
    const label = element('th');
    if (hour % 3 === 0) label.append(element('span', hourLabel(hour)));
    label.scope = 'col';
    label.setAttribute('aria-label', hourLabel(hour));
    heading.append(label);
  }
  table.tBodies[0]?.remove();
  const body = table.createTBody();
  for (const day of days) {
    const row = body.insertRow();
    const label = element('th', dayNames[day]);
    label.scope = 'row';
    row.append(label);
    for (let hour = 0; hour < 24; hour++) {
      const cell = row.insertCell();
      const values = metric(selection.bridge, selection.direction, day, hour);
      const button = element('button');
      button.type = 'button';
      button.dataset.day = day;
      button.dataset.hour = String(hour);
      button.style.setProperty('--cell', color(values?.average ?? 0));
      button.classList.toggle('missing', !available(values));
      const description = values?.average == null ? 'No observed hours' : format(values.average) + ' average crossings' + (available(values) ? '' : ', limited data');
      button.setAttribute('aria-label', dayNames[day] + ' ' + windowLabel(hour) + ', ' + description);
      button.addEventListener('click', () => selectHour(day, hour));
      button.addEventListener('pointerenter', event => {
        if (event.pointerType === 'mouse') renderDetail(day, hour);
      });
      button.addEventListener('keydown', navigateHeatmap);
      cell.append(button);
    }
  }
  table.onpointerleave = () => renderDetail(selection.day, selection.hour);
  const bridgeName = bridgeById.get(selection.bridge).name;
  byId('chart-title').textContent = bridgeName + ' · Average crossings per hour' + (selection.month === 'all' ? '' : ' in ' + periodLabel());
  table.setAttribute('aria-label', bridgeName + ', ' + periodLabel() + ', average bicycle counts by hour and day type');
  selectHour(selection.day, selection.hour);
  renderDataTable();
}

function navigateHeatmap(event) {
  const { day, hour } = event.currentTarget.dataset;
  const arrows = { ArrowLeft: -1, ArrowRight: 1 };
  let nextDay = day;
  let nextHour = Number(hour);
  if (event.key in arrows) nextHour = Math.max(0, Math.min(23, nextHour + arrows[event.key]));
  else if (event.key === 'ArrowUp') nextDay = 'weekday';
  else if (event.key === 'ArrowDown') nextDay = 'weekend';
  else if (event.key === 'Home') nextHour = 0;
  else if (event.key === 'End') nextHour = 23;
  else return;
  event.preventDefault();
  selectHour(nextDay, nextHour);
  byId('heatmap').querySelector('button[tabindex="0"]').focus();
}

function selectHour(day, hour) {
  selection.day = day;
  selection.hour = hour;
  byId('heatmap').querySelectorAll('button').forEach(button => {
    const active = button.dataset.day === day && Number(button.dataset.hour) === hour;
    button.tabIndex = active ? 0 : -1;
    button.setAttribute('aria-pressed', String(active));
  });
  renderDetail(day, hour);
}

function renderDetail(day, hour) {
  const row = metric(selection.bridge, selection.direction, day, hour);
  const detail = byId('hour-detail');
  const fields = [
    [windowLabel(hour), dayNames[day]],
    [format(row?.average), 'Average crossings'],
    [row ? row.n + ' of ' + row.expected : '—', 'Observed hours'],
  ];
  detail.replaceChildren(...fields.map(([value, label]) => {
    const group = element('div');
    group.append(element('strong', value), element('span', label));
    return group;
  }));
  if (!available(row)) detail.append(element('p', 'This hour has fewer complete observations than the comparison threshold.', 'warning'));
}

function renderDataTable() {
  const table = element('table', null, 'numbers');
  table.createCaption().textContent = 'Hourly counts for ' + bridgeById.get(selection.bridge).name + ' · ' + periodLabel() + ' · ' + byId('direction-select').selectedOptions[0].text;
  const heading = table.createTHead().insertRow();
  for (const title of ['Day', 'Hour', 'Average', 'Median', 'Observed', 'Coverage']) {
    const header = element('th', title);
    header.scope = 'col';
    heading.append(header);
  }
  const body = table.createTBody();
  for (const row of filteredRows()) {
    const current = body.insertRow();
    for (const value of [dayNames[row.dayType], hourLabel(row.hour), format(row.average), format(row.median), row.n, percent(row.coverage)]) current.insertCell().textContent = value;
  }
  byId('table-wrap').replaceChildren(table);
}

function chooseHour(bridge, direction, day, start, end, busiest = false) {
  const rows = filteredRows(bridge, direction).filter(row => row.dayType === day && row.hour >= start && row.hour < end && available(row));
  const order = busiest ? -1 : 1;
  return rows.sort((a, b) => order * (a.average - b.average) || a.hour - b.hour)[0];
}

function hourButton(row, text) {
  const button = element('button', text, 'hour-link');
  button.type = 'button';
  const bridge = bridgeById.get(row.bridge);
  const direction = bridge.directions.find(item => item.id === row.direction).label;
  button.setAttribute('aria-label', 'See ' + bridge.name + ' ' + dayNames[row.dayType] + ' ' + windowLabel(row.hour) + ', ' + direction);
  button.addEventListener('click', () => {
    selection.direction = row.direction;
    selection.view = selection.month === 'all' ? 'average' : 'month';
    chooseBridge(row.bridge, row.dayType, row.hour);
    const current = byId('heatmap').querySelector('button[tabindex="0"]');
    const viewport = byId('heatmap').parentElement;
    viewport.scrollLeft += current.getBoundingClientRect().left - viewport.getBoundingClientRect().left - viewport.clientWidth / 2;
    current.focus({ preventScroll: true });
    byId('explore').scrollIntoView({ block: 'start' });
  });
  return button;
}

function renderRideIdeas() {
  const bridge = selection.bridge;
  const ideas = [
    ['ride-quiet', chooseHour(bridge, 'both', 'weekday', 7, 20)],
    ['ride-commute', chooseHour(bridge, 'in', 'weekday', 7, 10)],
    ['ride-social', chooseHour(bridge, 'both', 'weekend', 0, 24, true)],
  ];
  for (const [id, row] of ideas) {
    const target = byId(id);
    if (!row) {
      target.textContent = 'Limited data';
      continue;
    }
    target.replaceChildren(
      hourButton(row, dayNames[row.dayType] + ' ' + windowLabel(row.hour)),
      element('span', format(row.average) + ' crossings on average')
    );
  }
}

function renderComparison() {
  updatePressed(byId('day-control'), 'day', selection.compareDay);
  const cards = data.bridges.map(bridge => {
    const card = element('article', null, 'compare-card');
    const quiet = chooseHour(bridge.id, 'both', selection.compareDay, 7, 20);
    card.append(element('h3', bridge.name), element('strong', quiet ? windowLabel(quiet.hour) : 'Limited data'));
    if (!quiet) return card;
    card.append(element('p', format(quiet.average) + ' crossings on average'));
    card.append(hourButton(quiet, 'See this hour'));
    return card;
  });
  byId('compare-list').replaceChildren(...cards);
}

function renderMethods() {
  const { start, end } = data.metadata;
  if (start && end) {
    const dateLabel = value => dates.format(new Date(value + 'T12:00:00Z'));
    byId('study-period').textContent = dateLabel(start) + ' – ' + dateLabel(end) + ' · Four bridges';
  }
  const benchmark = element('a', 'NYC DOT’s June 2025 counts');
  benchmark.href = 'https://www.nyc.gov/html/dot/downloads/pdf/east-river-bridge-24hr-cyclist-count-jun2025.pdf';
  const paragraph = byId('selection-method');
  paragraph.replaceChildren('We use the common year with continuous records across all four bridges. The totals for June 1–7, 2025 match ', benchmark, ' for every bridge and day. The spring clock change skipped one hour in March.');
  const dictionary = element('a', 'NYC DOT data dictionary');
  dictionary.href = data.metadata.dataDictionary;
  byId('direction-method').replaceChildren('The ', dictionary, ' defines IN as entering Manhattan and OUT as leaving Manhattan. Select either direction or view the combined total.');
  const list = element('ul');
  for (const bridge of data.bridges) {
    list.append(element('li', bridge.name + ' · ' + number.format(bridge.completeHours) + ' of ' + number.format(bridge.expectedHours) + ' hours for the year'));
  }
  byId('coverage-summary').append(list);
}

function renderMap() {
  const canvas = byId('bridge-map');
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density);
  canvas.height = Math.round(height * density);
  const ctx = canvas.getContext('2d');
  ctx.scale(density, density);

  const latitude = 40.729;
  const longitude = -73.974;
  const east = Math.cos(latitude * Math.PI / 180);
  const scale = Math.min((height - 84) / 0.065, (width - 110) / 0.047);
  const project = ([lon, lat]) => [width/2 + (lon - longitude) * east * scale, height/2 + (latitude - lat) * scale];
  ctx.strokeStyle = '#ceded310';
  ctx.lineWidth = 1;
  for (let x = 18; x < width; x += 36) {
    for (let y = 18; y < height; y += 36) ctx.strokeRect(x, y, 1, 1);
  }
  for (const feature of window.BOROUGHS?.features ?? []) {
    const polygons = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
    for (const polygon of polygons) {
      ctx.beginPath();
      for (const ring of polygon) {
        ring.forEach((point, i) => i === 0 ? ctx.moveTo(...project(point)) : ctx.lineTo(...project(point)));
        ctx.closePath();
      }
      ctx.fillStyle = '#2b4b43';
      ctx.fill('evenodd');
      ctx.strokeStyle = '#7d9d7d77';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  }

  const compact = width < 410;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#c3d6b5c7';
  ctx.font = '650 ' + (compact ? 9 : 11) + 'px system-ui';
  const boroughs = [
    ['MANHATTAN', [-73.9937, 40.747]],
    ['QUEENS', [-73.932, 40.740]],
    ['BROOKLYN', [-73.959, 40.6915]]
  ];
  for (const [text, position] of boroughs) {
    const [x, y] = project(position);
    const pad = ctx.measureText(text).width / 2 + 14;
    ctx.fillText(text, Math.max(pad, Math.min(width - pad, x)), Math.min(height-15,y));
  }

  // Anchor the leader to the actual bike path near the middle of each span.
  const targets = {brooklyn:-73.9965,manhattan:-73.9903,williamsburg:-73.9724,queensboro:-73.9531};
  const placements = {
    brooklyn: [-1, compact ? 20 : 38, compact ? 32 : 42],
    manhattan: [-1, compact ? 31 : 55, compact ? -45 : -60],
    williamsburg: [1, compact ? 42 : 67, compact ? -17 : -24],
    queensboro: [1, compact ? 20 : 46, compact ? -19 : -24]
  };
  for(const [id, paths] of Object.entries(window.BRIDGE_ROUTES)) {
    const active = selection.bridge === 'overall' || selection.bridge === id;
    const route = new Path2D();
    let anchor;
    for(const path of paths) {
      route.moveTo(...project(path[0]));
      for(let i=1;i<path.length;i++) {
        route.lineTo(...project(path[i]));
        const [a,b]=path[i-1], [c,d]=path[i];
        if(a!==c && (a-targets[id])*(c-targets[id])<=0)
          anchor=project([targets[id], b+(d-b)*(targets[id]-a)/(c-a)]);
      }
    }
    ctx.lineCap='round';
    ctx.lineJoin='round';
    ctx.lineWidth = compact ? 5 : 6;
    ctx.strokeStyle='#122e2dc9';
    ctx.stroke(route);
    ctx.lineWidth = active ? (compact ? 2.8 : 3.6) : 2.3;
    ctx.strokeStyle=active ? '#d7efaf' : '#90b899';
    ctx.stroke(route);
    const [x,y]=anchor;
    const marker = byId('map-points').querySelector('[data-bridge="' + id + '"]');
    const [side,dx,dy] = placements[id];
    const w=marker.offsetWidth,h=marker.offsetHeight;
    const left=Math.max(9,Math.min(width-w-9,x+(side===1?dx:-dx-w)));
    const top=Math.max(35+h/2,Math.min(height-12-h/2,y+dy));
    marker.style.left=left+'px';
    marker.style.top=top+'px';
    const end=left+(side===1 ? 9 : w-9);
    ctx.beginPath();
    ctx.moveTo(x,y);
    ctx.lineTo(end,top);
    ctx.lineWidth=1.15;
    ctx.strokeStyle='#c9dec1bc';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x,y,active ? 4.1 : 3,0,2*Math.PI);
    ctx.fillStyle=active?'#e4f9bd':'#a9ceaf';
    ctx.fill();
    ctx.lineWidth=1.1;
    ctx.strokeStyle='#244737';
    ctx.stroke();
  }

}

if (data?.hourly?.length && bridgeById.has(selection.bridge)) {
  makeBridgeButtons();
  byId('average-view').addEventListener('click', () => setView('average'));
  byId('timeline-view').addEventListener('click', () => {
    const previousMonth = selection.month;
    setView('timeline');
    if (previousMonth !== 'all') {
      byId('timeline').querySelector('[data-month="' + previousMonth + '"]').focus({ preventScroll: true });
    }
  });
  byId('plan-bridge').addEventListener('change', event => chooseBridge(event.target.value));
  chooseBridge(selection.bridge);
  renderComparison();
  renderMethods();
  if (location.protocol === 'file:') {
    const source = byId('download-source');
    source.href = '../analysis.py';
    source.textContent = 'Download analysis script (Python) ↓';
  }
  byId('direction-select').addEventListener('change', event => {
    selection.direction = event.target.value;
    renderExplorer();
  });
  byId('day-control').addEventListener('click', event => {
    if (event.target.dataset.day) {
      selection.compareDay = event.target.dataset.day;
      renderComparison();
    }
  });
  new ResizeObserver(renderMap).observe(byId('bridge-map'));
} else {
  byId('data-error').hidden = false;
  byId('view-control').hidden = true;
  byId('data-error').textContent = 'The count summaries could not load. Reopen the report with the full project folder available.';
  byId('table-details').hidden = true;
  byId('compare').hidden = true;
  byId('plan').hidden = true;
  byId('download-counts').hidden = true;
}
