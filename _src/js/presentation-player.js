document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.presentation-detail').forEach((root) => {
        const viewButtons = Array.from(root.querySelectorAll('.presentation-player-mode'));
        const play = root.querySelector('[data-player-play]');
        const fullscreen = root.querySelector('[data-player-fullscreen]');
        const progress = root.querySelector('[data-player-progress]');
        const player = root.querySelector('.presentation-player');
        let stopPlayback = () => {};

        const setView = (reading, reveal) => {
            if (reading) stopPlayback();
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
            let timer = null;
            let playbackState = 'ready';
            let remaining = slideDuration;
            let deadline = 0;
            let advancingAutomatically = false;

            const currentIndex = () => Math.max(0, slides.indexOf(reveal.getCurrentSlide()));
            const update = () => {
                const current = currentIndex();
                root.removeAttribute('data-player-completed');
                Array.from(progress.children).forEach((segment, index) => {
                    if (index === current) segment.setAttribute('aria-current', 'step');
                    else segment.removeAttribute('aria-current');
                    segment.dataset.complete = String(index < current);
                });
            };
            const renderState = () => {
                const isPlaying = playbackState === 'playing';
                const isPaused = playbackState === 'paused';
                root.toggleAttribute('data-player-playing', isPlaying);
                root.toggleAttribute('data-player-paused', isPaused);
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
                    remaining = slideDuration;
                    if (reveal.isLastSlide()) { finish(); return; }
                    advancingAutomatically = true;
                    reveal.next();
                    advancingAutomatically = false;
                    if (playbackState === 'playing') schedule();
                }, remaining);
            };
            const start = () => {
                if (root.classList.contains('presentation-player--reading') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
                if (playbackState === 'complete') reveal.slide(0);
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

            slides.forEach((slide, index) => {
                const segment = document.createElement('button');
                segment.type = 'button';
                segment.setAttribute('aria-label', `Go to slide ${index + 1}`);
                segment.addEventListener('click', () => { stop(); reveal.slide(index); });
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
