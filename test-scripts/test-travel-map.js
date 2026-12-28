const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('_src/js/travel-map.js', 'utf8');

function element(tagName) {
  return {
    tagName,
    attributes: {},
    children: [],
    innerHTML: 'fallback',
    textContent: '',
    appendChild(child) {
      this.children.push(child);
    },
    getAttribute(name) {
      return this.attributes[name] ?? null;
    },
    setAttribute(name, value) {
      this.attributes[name] = value;
    }
  };
}

function runMap(places, leaflet) {
  const mapContainer = element('div');
  mapContainer.attributes['data-places'] = JSON.stringify(places);
  const status = element('p');
  const appended = [];
  let ready;
  const document = {
    addEventListener(eventName, callback) {
      if (eventName === 'DOMContentLoaded') {
        ready = callback;
      }
    },
    getElementById(id) {
      return {
        'travel-map': mapContainer,
        'travel-map-status': status
      }[id] ?? null;
    },
    createElement(tagName) {
      return element(tagName);
    },
    head: {
      appendChild(child) {
        appended.push(child);
      }
    }
  };
  const logs = [];
  vm.runInNewContext(source, {
    document,
    window: { L: leaflet },
    URL,
    console: {
      error: (...args) => logs.push(args),
      info: (...args) => logs.push(args),
      warn: (...args) => logs.push(args)
    }
  });
  ready();
  return { mapContainer, status, appended, logs };
}

let fittedBounds;
let tileOptions;
let tileEvents = {};
const markers = [];
const popups = [];
const map = {
  setView() {
    return this;
  },
  fitBounds(bounds, options) {
    fittedBounds = { bounds, options };
    return this;
  }
};
const leaflet = {
  map(container) {
    assert.ok(container);
    return map;
  },
  tileLayer(url, options) {
    assert.equal(url, 'https://tile.openstreetmap.org/{z}/{x}/{y}.png');
    tileOptions = options;
    return {
      on(eventName, callback) {
        tileEvents[eventName] = callback;
        return this;
      },
      addTo() {
        return this;
      }
    };
  },
  marker(coordinates) {
    markers.push(coordinates);
    return {
      addTo() {
        return this;
      },
      bindPopup(content, options) {
        popups.push({ content, options });
        return this;
      }
    };
  }
};

const places = [
  {
    id: 'place-one',
    name: '<script>alert(1)</script>',
    lat: 41.9,
    lon: -87.6,
    category: 'restaurant',
    description: 'A'.repeat(260),
    personalNote: 'B'.repeat(180),
    practicalInfo: {
      price: 'C'.repeat(90),
      hours: 'D'.repeat(100),
      phone: '312-555-0123',
      website: 'javascript:alert(1)'
    }
  },
  { id: 'place-two', name: 'Valid place', lat: '42.1', lon: '-87.5' },
  { id: 'bad-number', name: 'Invalid number', lat: '41north', lon: -87.5 },
  { id: 'empty-coordinate', name: 'Empty coordinate', lat: '', lon: -87.5 },
  { id: 'null-coordinate', name: 'Null coordinate', lat: null, lon: -87.5 },
  { id: 'out-of-range', name: 'Invalid range', lat: 91, lon: -87.5 }
];
const result = runMap(places, leaflet);

assert.deepEqual(JSON.parse(JSON.stringify(markers)), [[41.9, -87.6], [42.1, -87.5]]);
assert.deepEqual(
  JSON.parse(JSON.stringify(fittedBounds.bounds)),
  [[41.9, -87.6], [42.1, -87.5]]
);
assert.equal(fittedBounds.options.maxZoom, 16);
assert.equal(tileOptions.referrerPolicy, 'strict-origin-when-cross-origin');
assert.equal(popups.length, 2);
assert.ok(popups[0].content.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
assert.ok(popups[0].content.includes('href="#place-one"'));
assert.ok(popups[0].content.includes('tel:3125550123'));
assert.ok(!popups[0].content.includes('javascript:'));
assert.ok(popups[0].content.length < 1200);
assert.equal(popups[0].options.closeButton, true);
assert.equal(popups[0].options.maxHeight, 240);
assert.equal(result.mapContainer.innerHTML, '');
assert.match(result.status.textContent, /Map loaded/);

const failedTile = {};
const otherTile = {};
tileEvents.tileerror({ tile: failedTile });
assert.match(result.status.textContent, /tiles could not be loaded/);
tileEvents.tileload({ tile: otherTile });
assert.match(result.status.textContent, /tiles could not be loaded/);
tileEvents.tileload({ tile: failedTile });
assert.match(result.status.textContent, /tiles loaded/);
tileEvents.tileerror({ tile: failedTile });
assert.match(result.status.textContent, /tiles could not be loaded/);
tileEvents.tileunload({ tile: failedTile });
assert.match(result.status.textContent, /tiles loaded/);

const emptyResult = runMap([{ id: 'invalid', lat: 91, lon: 181 }], leaflet);
assert.equal(emptyResult.mapContainer.innerHTML, 'fallback');
assert.match(emptyResult.status.textContent, /No places have valid coordinates/);

const failedLoad = runMap([], undefined);
const script = failedLoad.appended.find(child => child.tagName === 'script');
assert.ok(script.src.endsWith('/leaflet.js'));
script.onerror();
assert.match(failedLoad.status.textContent, /map library could not be loaded/);

console.log('Travel map checks passed.');
