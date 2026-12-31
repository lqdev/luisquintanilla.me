document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.presentation-detail').forEach((root) => {
        const viewButtons = Array.from(root.querySelectorAll('.presentation-player-mode'));
        const play = root.querySelector('[data-player-play]');
        const fullscreen = root.querySelector('[data-player-fullscreen]');
        const progress = root.querySelector('[data-player-progress]');
        const player = root.querySelector('.presentation-player');
        let stopPlayback = () => {};

        const setView = async (reading, reveal) => {
            if (reading) stopPlayback();
            if (reading && player && document.fullscreenElement === player) await document.exitFullscreen();
            const update = () => {
                root.classList.toggle('presentation-player--reading', reading);
                viewButtons.forEach((button) => button.setAttribute('aria-pressed', String((button.dataset.view === 'reading') === reading)));
                if (reveal) reveal.layout();
            };
            const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            if (!reducedMotion && document.startViewTransition) document.startViewTransition(update);
            else update();
        };

        viewButtons.forEach((button) => button.addEventListener('click', () => setView(button.dataset.view === 'reading', root.__presentationReveal)));

        root.addEventListener('presentationplayerready', (event) => {
            const reveal = event.detail.reveal;
            root.__presentationReveal = reveal;
            const slides = reveal.getSlides();
            const slideDuration = 6000;
            const longDeck = slides.length > 12;
            let timer = null;
            let playbackState = 'ready';
            let remaining = slideDuration;
            let deadline = 0;
            let advancingAutomatically = false;

            const currentIndex = () => Math.max(0, slides.indexOf(reveal.getCurrentSlide()));
            const currentDuration = () => {
                const authored = Number(reveal.getCurrentSlide()?.getAttribute('data-autoslide'));
                return Number.isFinite(authored) && authored > 0 ? authored : slideDuration;
            };
            const update = () => {
                const current = currentIndex();
                root.removeAttribute('data-player-completed');
                if (longDeck) {
                    progress.style.setProperty('--player-progress', `${slides.length <= 1 ? 100 : (current / (slides.length - 1)) * 100}%`);
                    const counter = progress.querySelector('[data-player-counter]');
                    if (counter) counter.textContent = `${current + 1} of ${slides.length}`;
                    return;
                }
                Array.from(progress.children).forEach((segment, index) => {
                    if (index === current) segment.setAttribute('aria-current', 'step');
                    else segment.removeAttribute('aria-current');
                    segment.dataset.complete = String(index < current);
                });
            };
            const renderState = () => {
                const isPlaying = playbackState === 'playing';
                const isPaused = playbackState === 'paused';
                if (isPlaying) root.setAttribute('data-player-playing', 'true');
                else root.removeAttribute('data-player-playing');
                if (isPaused) root.setAttribute('data-player-paused', 'true');
                else root.removeAttribute('data-player-paused');
                play.textContent = isPlaying ? 'Pause' : isPaused ? 'Resume' : playbackState === 'complete' ? 'Replay' : 'Play';
                play.setAttribute('aria-label', isPlaying ? 'Pause automatic playback' : isPaused ? 'Resume automatic playback' : playbackState === 'complete' ? 'Replay presentation' : 'Play presentation automatically');
                play.setAttribute('aria-pressed', String(isPlaying));
            };
            const stop = () => {
                if (timer !== null) window.clearTimeout(timer);
                timer = null;
                playbackState = 'ready';
                remaining = slideDuration;
                renderState();
            };
            stopPlayback = stop;
            const finish = () => {
                timer = null;
                playbackState = 'complete';
                root.dataset.playerCompleted = 'true';
                Array.from(progress.children).forEach((segment) => { segment.dataset.complete = 'true'; });
                renderState();
            };
            const schedule = () => {
                deadline = performance.now() + remaining;
                timer = window.setTimeout(() => {
                    timer = null;
                    const pendingFragment = reveal.getCurrentSlide()?.querySelector('.fragment:not(.visible)');
                    if (reveal.isLastSlide() && !pendingFragment) { finish(); return; }
                    advancingAutomatically = true;
                    reveal.next();
                    advancingAutomatically = false;
                    remaining = currentDuration();
                    if (playbackState === 'playing') schedule();
                }, remaining);
            };
            const start = () => {
                if (root.classList.contains('presentation-player--reading') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
                if (playbackState === 'complete') reveal.slide(0);
                remaining = currentDuration();
                playbackState = 'playing';
                renderState();
                schedule();
            };
            const pause = () => {
                if (playbackState !== 'playing') return;
                window.clearTimeout(timer);
                timer = null;
                remaining = Math.max(0, deadline - performance.now());
                playbackState = 'paused';
                renderState();
            };
            const resume = () => {
                if (playbackState !== 'paused') { start(); return; }
                playbackState = 'playing';
                renderState();
                schedule();
            };

            if (longDeck) {
                progress.classList.add('presentation-player-progress--long');
                const track = document.createElement('span');
                track.className = 'presentation-player-progress-track';
                track.setAttribute('aria-hidden', 'true');
                const counter = document.createElement('span');
                counter.dataset.playerCounter = 'true';
                counter.className = 'presentation-player-counter';
                progress.append(track, counter);
            } else slides.forEach((slide, index) => {
                const segment = document.createElement('button');
                segment.type = 'button';
                segment.setAttribute('aria-label', `Go to slide ${index + 1}`);
                segment.addEventListener('click', () => {
                    stop();
                    const position = reveal.getIndices(slide);
                    reveal.slide(position.h, position.v);
                });
                progress.append(segment);
            });
            play.addEventListener('click', () => playbackState === 'playing' ? pause() : playbackState === 'paused' ? resume() : start());
            reveal.on('slidechanged', () => { if (playbackState === 'playing' && !advancingAutomatically) stop(); update(); });
            document.addEventListener('visibilitychange', () => { if (document.hidden && playbackState === 'playing') pause(); });

            if (fullscreen && player) {
                fullscreen.addEventListener('click', async () => {
                    if (document.fullscreenElement) await document.exitFullscreen();
                    else if (player.requestFullscreen) await player.requestFullscreen();
                });
                document.addEventListener('fullscreenchange', () => {
                    fullscreen.textContent = document.fullscreenElement === player ? 'Exit fullscreen' : 'Fullscreen';
                    fullscreen.setAttribute('aria-label', document.fullscreenElement === player ? 'Exit fullscreen' : 'Enter fullscreen');
                    reveal.layout();
                });
            }
            update();
        });
    });
});
