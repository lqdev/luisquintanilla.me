// Shared shell appearance controls. Lighting and presentation are orthogonal;
// system preference is only authoritative while the lighting choice is system.
const appearanceDefaults = Object.freeze({
    lighting: 'system',
    presentation: 'standard'
});
const appearanceStorageKeys = Object.freeze({
    lighting: 'lighting',
    presentation: 'presentation',
    legacyLighting: 'theme'
});
const validLighting = new Set(['system', 'day', 'night']);
const validPresentation = new Set(['standard', 'field']);
let appearanceState = { ...appearanceDefaults };
let systemLightingQuery = null;

function readAppearanceStorage(key) {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeAppearanceStorage(key, value) {
    try {
        localStorage.setItem(key, value);
        return true;
    } catch {
        return false;
    }
}

function removeAppearanceStorage(key) {
    try {
        localStorage.removeItem(key);
    } catch {
        // Appearance still works for this page when storage is unavailable.
    }
}

function migratedAppearancePreferences() {
    let lighting = readAppearanceStorage(appearanceStorageKeys.lighting);
    const presentation = readAppearanceStorage(appearanceStorageKeys.presentation);

    if (!validLighting.has(lighting)) {
        const legacyTheme = readAppearanceStorage(appearanceStorageKeys.legacyLighting);
        if (legacyTheme === 'light') {
            lighting = 'day';
        } else if (legacyTheme === 'dark') {
            lighting = 'night';
        } else {
            lighting = appearanceDefaults.lighting;
        }

        if (validLighting.has(lighting) && lighting !== 'system') {
            if (writeAppearanceStorage(appearanceStorageKeys.lighting, lighting)) {
                removeAppearanceStorage(appearanceStorageKeys.legacyLighting);
            }
        }
    }

    return {
        lighting: validLighting.has(lighting) ? lighting : appearanceDefaults.lighting,
        presentation: validPresentation.has(presentation)
            ? presentation
            : appearanceDefaults.presentation
    };
}

function effectiveTheme(lighting) {
    if (lighting === 'day') return 'day';
    if (lighting === 'night') return 'night';
    return systemLightingQuery?.matches ? 'night' : 'day';
}

function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.body?.setAttribute('data-theme', theme === 'night' ? 'dark' : 'light');
}

function updateAppearanceControls() {
    document.querySelectorAll('[data-appearance-lighting]').forEach(button => {
        button.setAttribute(
            'aria-pressed',
            String(button.dataset.appearanceLighting === appearanceState.lighting)
        );
    });
    document.querySelectorAll('[data-appearance-presentation]').forEach(button => {
        button.setAttribute(
            'aria-pressed',
            String(button.dataset.appearancePresentation === appearanceState.presentation)
        );
    });

    const status = document.getElementById('appearance-status');
    if (status) {
        const lighting = appearanceState.lighting === 'system'
            ? 'System lighting'
            : `${appearanceState.lighting === 'day' ? 'Day' : 'Night'} lighting`;
        const presentation = appearanceState.presentation === 'field'
            ? 'Field presentation'
            : 'Standard presentation';
        status.textContent = `${lighting} · ${presentation}`;
    }
}

function applyAppearance(lighting, presentation) {
    appearanceState = {
        lighting: validLighting.has(lighting) ? lighting : appearanceDefaults.lighting,
        presentation: validPresentation.has(presentation) ? presentation : appearanceDefaults.presentation
    };
    document.documentElement.setAttribute('data-lighting', appearanceState.lighting);
    document.documentElement.setAttribute('data-presentation', appearanceState.presentation);
    document.documentElement.setAttribute('data-mode', appearanceState.presentation);
    applyTheme(effectiveTheme(appearanceState.lighting));
    updateAppearanceControls();
}

function initializeTheme() {
    systemLightingQuery = window.matchMedia
        ? window.matchMedia('(prefers-color-scheme: dark)')
        : null;
    const preferences = migratedAppearancePreferences();
    applyAppearance(preferences.lighting, preferences.presentation);

    if (systemLightingQuery?.addEventListener) {
        systemLightingQuery.addEventListener('change', () => {
            if (appearanceState.lighting === 'system') {
                applyAppearance(appearanceState.lighting, appearanceState.presentation);
            }
        });
    } else if (systemLightingQuery?.addListener) {
        systemLightingQuery.addListener(() => {
            if (appearanceState.lighting === 'system') {
                applyAppearance(appearanceState.lighting, appearanceState.presentation);
            }
        });
    }
}

function selectLighting(lighting) {
    if (!validLighting.has(lighting)) return;
    applyAppearance(lighting, appearanceState.presentation);
    writeAppearanceStorage(appearanceStorageKeys.lighting, lighting);
    removeAppearanceStorage(appearanceStorageKeys.legacyLighting);
}

function selectPresentation(presentation) {
    if (!validPresentation.has(presentation)) return;
    applyAppearance(appearanceState.lighting, presentation);
    writeAppearanceStorage(appearanceStorageKeys.presentation, presentation);
}

function setupAppearanceControls() {
    document.querySelectorAll('[data-appearance-lighting]').forEach(button => {
        button.removeAttribute('disabled');
        button.addEventListener('click', () => selectLighting(button.dataset.appearanceLighting));
    });
    document.querySelectorAll('[data-appearance-presentation]').forEach(button => {
        button.removeAttribute('disabled');
        button.addEventListener('click', () => selectPresentation(button.dataset.appearancePresentation));
    });

    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
            const control = document.querySelector('.appearance-control[open]');
            if (control) {
                control.removeAttribute('open');
                control.querySelector('summary')?.focus();
            }
        }

        if (event.altKey && event.key.toLowerCase() === 't') {
            event.preventDefault();
            selectLighting(effectiveTheme(appearanceState.lighting) === 'night' ? 'day' : 'night');
        }
    });
}

function toggleTheme() {
    selectLighting(effectiveTheme(appearanceState.lighting) === 'night' ? 'day' : 'night');
}

document.addEventListener('DOMContentLoaded', () => {
    initializeTheme();
    setupAppearanceControls();
});

// Legacy function for backward compatibility (if needed)
function switchTheme() {
    toggleTheme();
}