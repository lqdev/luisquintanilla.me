'use strict';

document.addEventListener('DOMContentLoaded', function() {
    const mapContainer = document.getElementById('travel-map');
    if (!mapContainer) {
        return;
    }

    const status = document.getElementById('travel-map-status');
    const setStatus = message => {
        if (status) {
            status.textContent = message;
        }
    };

    if (!window.L) {
        const linkElement = document.createElement('link');
        linkElement.rel = 'stylesheet';
        linkElement.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(linkElement);

        const scriptElement = document.createElement('script');
        scriptElement.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
        scriptElement.onload = initializeMap;
        scriptElement.onerror = () => {
            setStatus('The map library could not be loaded. Use the recommendations below.');
        };
        document.head.appendChild(scriptElement);
    } else {
        initializeMap();
    }

    function initializeMap() {
        const leaflet = window.L;
        if (!leaflet) {
            setStatus('The map library could not be loaded. Use the recommendations below.');
            return;
        }

        let places;
        try {
            places = JSON.parse(mapContainer.getAttribute('data-places') || '[]');
        } catch (error) {
            console.error('Travel map data is invalid:', error);
            setStatus('Place data could not be read. Use the recommendations below.');
            return;
        }

        if (!Array.isArray(places) || places.length === 0) {
            setStatus('No places are available to map. Use the recommendations below.');
            return;
        }

        const validPlaces = places.flatMap(place => {
            if (!place || typeof place !== 'object') {
                return [];
            }

            const lat = coordinate(place.lat);
            const lon = coordinate(place.lon);
            if (lat === null || lat < -90 || lat > 90
                || lon === null || lon < -180 || lon > 180) {
                return [];
            }

            return [{ ...place, lat, lon }];
        });

        if (validPlaces.length === 0) {
            setStatus('No places have valid coordinates. Use the recommendations below.');
            return;
        }

        try {
            mapContainer.innerHTML = '';
            const map = leaflet.map(mapContainer)
                .setView([validPlaces[0].lat, validPlaces[0].lon], 13);
            const tileLayer = leaflet.tileLayer(
                'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                {
                    maxZoom: 19,
                    referrerPolicy: 'strict-origin-when-cross-origin',
                    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
                }
            );
            let hasLoadedTile = false;
            const failedTiles = new Set();
            const updateTileStatus = () => {
                if (failedTiles.size > 0) {
                    setStatus('Map tiles could not be loaded. Use the recommendations below.');
                } else if (hasLoadedTile) {
                    setStatus('Map tiles loaded. Select a marker to see place details.');
                } else {
                    setStatus('Map loaded. Map tiles are loading; select a marker for place details.');
                }
            };
            tileLayer.on('tileload', event => {
                hasLoadedTile = true;
                failedTiles.delete(event.tile);
                updateTileStatus();
            });
            tileLayer.on('tileerror', event => {
                failedTiles.add(event.tile);
                updateTileStatus();
            });
            tileLayer.on('tileunload', event => {
                failedTiles.delete(event.tile);
                updateTileStatus();
            });
            tileLayer.addTo(map);

            const markerCoordinates = [];
            validPlaces.forEach(place => {
                const marker = leaflet.marker([place.lat, place.lon]).addTo(map);
                marker.bindPopup(createPopupContent(place), {
                    closeButton: true,
                    maxWidth: 280,
                    maxHeight: 240,
                    autoPanPadding: [16, 16]
                });
                markerCoordinates.push([place.lat, place.lon]);
            });

            if (markerCoordinates.length > 1) {
                map.fitBounds(markerCoordinates, { padding: [20, 20], maxZoom: 16 });
            } else {
                map.setView(markerCoordinates[0], 14);
            }

            if (failedTiles.size === 0 && !hasLoadedTile) {
                setStatus('Map loaded. Map tiles are loading; select a marker for place details.');
            }
        } catch (error) {
            console.error('Error initializing travel map:', error);
            setStatus('The interactive map could not be initialized. Use the recommendations below.');
        }
    }

    function createPopupContent(place) {
        const content = [
            '<div class="travel-map-popup">',
            `<h3>${escapeHtml(boundedText(place.name, 100) || 'Unnamed place')}</h3>`
        ];

        const category = boundedText(place.category, 48);
        const description = boundedText(place.description, 180);
        const personalNote = boundedText(place.personalNote, 140);
        if (category) {
            content.push(`<p class="travel-map-category">${escapeHtml(category)}</p>`);
        }
        if (description) {
            content.push(`<p>${escapeHtml(description)}</p>`);
        }
        if (personalNote) {
            content.push(`<p class="travel-map-tip"><strong>Personal tip:</strong> ${escapeHtml(personalNote)}</p>`);
        }

        const info = place.practicalInfo;
        if (info && typeof info === 'object') {
            const details = [];
            const price = boundedText(info.price, 56);
            const hours = boundedText(info.hours, 72);
            const phone = safePhoneNumber(info.phone);
            const website = safeHttpUrl(info.website);
            if (price) {
                details.push(`<span>${escapeHtml(price)}</span>`);
            }
            if (hours) {
                details.push(`<span>${escapeHtml(hours)}</span>`);
            }
            if (phone) {
                details.push(`<a href="tel:${escapeHtml(phone)}">${escapeHtml(phone)}</a>`);
            }
            if (website) {
                details.push(`<a href="${escapeHtml(website)}" target="_blank" rel="noopener noreferrer">Website</a>`);
            }
            if (details.length > 0) {
                content.push(`<p class="travel-map-practical">${details.join(' · ')}</p>`);
            }
        }

        const placeId = typeof place.id === 'string' ? place.id.trim() : '';
        if (placeId) {
            content.push(
                `<p><a class="travel-map-place-link" href="#${escapeHtml(encodeURIComponent(placeId))}">View recommendation details</a></p>`
            );
        }

        const mapUrl = new URL('https://www.openstreetmap.org/');
        mapUrl.searchParams.set('mlat', String(place.lat));
        mapUrl.searchParams.set('mlon', String(place.lon));
        mapUrl.searchParams.set('zoom', '18');
        content.push(
            `<p><a href="${escapeHtml(mapUrl.href)}" target="_blank" rel="noopener noreferrer">Open in OpenStreetMap</a></p>`,
            '</div>'
        );
        return content.join('');
    }

    function boundedText(value, maxLength) {
        if (typeof value !== 'string') {
            return '';
        }
        const text = value.replace(/\s+/g, ' ').trim();
        return text.length <= maxLength
            ? text
            : `${text.slice(0, maxLength - 1).trimEnd()}…`;
    }

    function coordinate(value) {
        if (typeof value === 'number') {
            return Number.isFinite(value) ? value : null;
        }
        if (typeof value === 'string' && value.trim() !== '') {
            const parsed = Number(value);
            return Number.isFinite(parsed) ? parsed : null;
        }
        return null;
    }

    function safeHttpUrl(value) {
        if (typeof value !== 'string' || value.length > 2048) {
            return null;
        }
        try {
            const url = new URL(value);
            return (url.protocol === 'http:' || url.protocol === 'https:')
                && !url.username
                && !url.password
                ? url.href
                : null;
        } catch {
            return null;
        }
    }

    function safePhoneNumber(value) {
        if (typeof value !== 'string' || !/^\+?[0-9(). -]{3,30}$/.test(value.trim())) {
            return null;
        }
        return value.trim().replace(/[(). -]/g, '');
    }

    function escapeHtml(value) {
        return String(value).replace(/[&<>"']/g, character => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        })[character]);
    }
});
