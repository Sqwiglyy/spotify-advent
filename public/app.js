import { connectSpotify, finishSpotify } from './spotify.js';
const byId = id => document.getElementById(id);
const status = byId('status');
const workerUrl = window.MIXTAPE_WORKER_URL || '';
const dialog = document.querySelector('dialog');
const codePattern = /^[A-Z0-9]{6}$/;
const trackPattern = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/[A-Za-z0-9]{22}\/?(?:[?#].*)?$/;
const sections = ['home', 'creator', 'shared', 'calendar', 'view'];
let doorRequest;
let refreshTimer;
function openedDoors(code) {
  try {
    return new Set(JSON.parse(localStorage.getItem('mixtape-opened-' + code) || '[]'));
  } catch {
    return new Set();
  }
}
function rememberDoor(code, day) {
  const opened = openedDoors(code);
  opened.add(day);
  try {
    localStorage.setItem('mixtape-opened-' + code, JSON.stringify([...opened]));
  } catch {
    // The calendar remains usable if browser storage is unavailable.
  }
  if (opened.size === 24) byId('finale').hidden = false;
}

function show(section) {
  clearInterval(refreshTimer);
  const route = new URL(location.href);
  if (section !== 'calendar') {
    route.searchParams.delete('code');
    history.replaceState(null, '', route);
  }
  for (const [id, target] of [['nav-home', 'home'], ['nav-create', 'creator'], ['nav-view', 'view']]) {
    const button = byId(id);
    if (section === target || (target === 'view' && section === 'calendar')) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  }
  for (const id of sections) byId(id).hidden = id !== section;
  status.textContent = '';
}

async function api(path, options) {
  if (location.hostname.endsWith('.github.io') && !workerUrl) {
    throw new Error('The calendar service URL has not been configured.');
  }
  const response = await fetch(workerUrl + '/api/calendars' + path, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const fields = Array.from({ length: 24 }, (_, index) => {
  const label = document.createElement('label');
  label.textContent = 'December ' + (index + 1);
  const input = document.createElement('input');
  input.type = 'url';
  input.placeholder = 'https://open.spotify.com/track/…';
  input.required = true;
  input.maxLength = 500;
  label.append(input);
  byId('tracks').append(label);
  return input;
});

function updateProgress() {
  const count = fields.filter(field => trackPattern.test(field.value.trim())).length;
  byId('progress').textContent = count + ' of 24 song links ready';
  byId('create-button').disabled = count !== 24 || !byId('calendar-title').value.trim();
}

byId('start').addEventListener('click', () => {
  show('creator');
  updateProgress();
  fields[0].focus();
});
byId('nav-home').addEventListener('click', () => show('home'));
byId('nav-create').addEventListener('click', () => byId('start').click());
byId('nav-view').addEventListener('click', () => {
  show('view');
  byId('code').focus();
});
byId('tracks').addEventListener('input', updateProgress);
byId('calendar-title').addEventListener('input', updateProgress);

byId('create').addEventListener('submit', async event => {
  event.preventDefault();
  const button = byId('create-button');
  if (button.disabled) return;
  button.textContent = 'Creating…';
  button.disabled = true;
  const fieldset = byId('tracks');
  fieldset.inert = true;
  status.textContent = '';
  try {
    const { code } = await api('', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: byId('calendar-title').value.trim(), tracks: fields.map(field => field.value.trim()) })
    });
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('code', code);
    document.querySelector('.share-code').textContent = code;
    byId('open-created').href = url.href;
    byId('copy').onclick = async () => {
      try {
        await navigator.clipboard.writeText(url.href);
        status.textContent = 'Share link copied.';
      } catch {
        status.textContent = url.href;
      }
    };
    show('shared');
  } catch (error) {
    status.textContent = error.message;
  } finally {
    fieldset.inert = false;
    button.textContent = 'Create calendar';
    updateProgress();
  }
});

byId('join').addEventListener('submit', event => {
  event.preventDefault();
  const code = byId('code').value.trim().toUpperCase();
  if (codePattern.test(code)) join(code);
});

function doorOrder(code) {
  const days = Array.from({ length: 24 }, (_, index) => index + 1);
  let seed = 2166136261;
  for (const character of code) {
    seed = Math.imul(seed ^ character.charCodeAt(0), 16777619);
  }
  seed = seed >>> 0 || 1;
  for (let index = days.length - 1; index > 0; index--) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const target = Math.floor((seed >>> 0) / 4294967296 * (index + 1));
    [days[index], days[target]] = [days[target], days[index]];
  }
  return days;
}

function renderCalendar({ code, title, year, available, preview }) {
  byId('calendar-heading').textContent = title;
  byId('finale').hidden = !preview && (available < 24 || openedDoors(code).size < 24);
  byId('save-playlist').onclick = () => connectSpotify(code, byId('playlist-status'));
  byId('calendar-info').textContent = year + ' · Doors unlock at midnight London time.';
  const doors = doorOrder(code).map(day => {
    const button = document.createElement('button');
    const number = document.createElement('strong');
    const state = document.createElement('small');
    button.className = 'door';
    button.dataset.day = String(day);
    button.disabled = day > available;
    number.textContent = day;
    state.textContent = button.disabled ? 'Locked' : 'Open';
    button.setAttribute('aria-label', 'December ' + day + ', ' + state.textContent);
    button.append(number, state);
    button.onclick = () => openDoor(code, day);
    return button;
  });
  byId('doors').replaceChildren(...doors);
}

async function join(code) {
  const button = byId('join').querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  status.textContent = 'Looking up your calendar…';
  try {
    const data = await api('/' + code);
    show('calendar');
    renderCalendar(data);
    const url = new URL(location.href);
    url.searchParams.set('code', code);
    history.replaceState(null, '', url);
    clearInterval(refreshTimer);
    let available = data.available;
    refreshTimer = setInterval(async () => {
      try {
        const current = await api('/' + code);
        if (current.available !== available) {
          available = current.available;
          renderCalendar(current);
        }
      } catch {
        // Keep the displayed calendar available until the next refresh.
      }
    }, 30000);
  } catch (error) {
    status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
}

async function openDoor(code, day) {
  doorRequest?.abort();
  const request = new AbortController();
  doorRequest = request;
  const link = byId('track-link');
  const art = byId('art');
  art.hidden = true;
  art.removeAttribute('src');
  link.hidden = true;
  byId('track-title').textContent = 'December ' + day;
  byId('track-status').textContent = 'Opening the door…';
  dialog.showModal();
  try {
    const track = await api('/' + code + '/doors/' + day, { signal: request.signal });
    if (request.signal.aborted) return;
    rememberDoor(code, day);
    link.href = track.url;
    byId('song').textContent = track.title || '';
    if (track.cover) {
      art.onerror = () => { art.hidden = true; };
      art.src = track.cover;
      art.hidden = false;
    }
    link.hidden = false;
    byId('track-status').textContent = track.cover ? '' : 'Spotify artwork is currently unavailable.';
  } catch (error) {
    if (!request.signal.aborted) byId('track-status').textContent = error.message;
  }
}

dialog.addEventListener('close', () => doorRequest?.abort());
const oauthCode = await finishSpotify(api, byId('playlist-status'));
const initialCode = oauthCode || new URLSearchParams(location.search).get('code')?.toUpperCase();
if (initialCode && codePattern.test(initialCode)) {
  byId('code').value = initialCode;
  join(initialCode);
}
