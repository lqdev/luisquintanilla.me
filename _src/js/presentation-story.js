document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.presentation-detail--story').forEach((root) => {
        const buttons = Array.from(root.querySelectorAll('.presentation-story-mode'));
        if (buttons.length !== 2) return;

        let stopPlayback = () => {};
        buttons.forEach((button) => {
            button.addEventListener('click', () => {
                const reading = button.dataset.view === 'reading';
                if (reading) stopPlayback();
                root.classList.toggle('presentation-story--reading', reading);
                buttons.forEach((candidate) => {
                    candidate.setAttribute('aria-pressed', String(candidate === button));
                });
            });
        });

        root.addEventListener('presentationstoryready', (event) => {
            const reveal = event.detail.reveal;
            const progress = root.querySelector('[data-story-progress]');
            const play = root.querySelector('[data-story-play]');
            const scenes = reveal.getSlides();
            const slideDuration = 6000;
            let timer = null;
            let playing = false;
            let paused = false;
            let remaining = slideDuration;
            let deadline = 0;

            const update = () => {
                const current = reveal.getIndices().h || 0;
                root.removeAttribute('data-story-completed');
                Array.from(progress.children).forEach((segment, index) => {
                    if (index === current) segment.setAttribute('aria-current', 'step');
                    else segment.removeAttribute('aria-current');
                    segment.dataset.complete = String(index < current);
                });
            };

            const stopPlaybackLocal = () => {
                if (timer !== null) window.clearTimeout(timer);
                timer = null;
                playing = false;
                paused = false;
                remaining = slideDuration;
                play.textContent = 'Play';
                play.setAttribute('aria-pressed', 'false');
                play.setAttribute('aria-label', 'Play presentation automatically');
                root.removeAttribute('data-story-playing');
                root.removeAttribute('data-story-paused');
            };
            stopPlayback = stopPlaybackLocal;

            const finishPlayback = () => {
                stopPlaybackLocal();
                root.dataset.storyCompleted = 'true';
                Array.from(progress.children).forEach((segment) => {
                    segment.dataset.complete = 'true';
                });
            };

            const scheduleNext = () => {
                deadline = performance.now() + remaining;
                timer = window.setTimeout(() => {
                    timer = null;
                    remaining = slideDuration;
                    if ((reveal.getIndices().h || 0) >= scenes.length - 1) {
                        finishPlayback();
                        return;
                    }
                    reveal.next();
                    if (playing) scheduleNext();
                }, remaining);
            };

            const setPlayingLabel = () => {
                play.textContent = 'Pause';
                play.setAttribute('aria-pressed', 'true');
                play.setAttribute('aria-label', 'Pause automatic playback');
                root.dataset.storyPlaying = 'true';
                root.removeAttribute('data-story-paused');
            };

            const startPlayback = () => {
                if (root.classList.contains('presentation-story--reading')) return;
                if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
                if ((reveal.getIndices().h || 0) >= scenes.length - 1) {
                    remaining = slideDuration;
                    reveal.slide(0);
                }
                playing = true;
                paused = false;
                setPlayingLabel();
                scheduleNext();
            };

            const pausePlayback = () => {
                if (!playing) return;
                if (timer !== null) window.clearTimeout(timer);
                timer = null;
                remaining = Math.max(0, deadline - performance.now());
                playing = false;
                paused = true;
                play.textContent = 'Resume';
                play.setAttribute('aria-pressed', 'false');
                play.setAttribute('aria-label', 'Resume automatic playback');
                root.dataset.storyPaused = 'true';
            };

            const resumePlayback = () => {
                if (!paused) {
                    startPlayback();
                    return;
                }
                if (root.classList.contains('presentation-story--reading')) return;
                playing = true;
                paused = false;
                setPlayingLabel();
                scheduleNext();
            };

            scenes.forEach((scene, index) => {
                const segment = document.createElement('button');
                segment.type = 'button';
                segment.setAttribute('aria-label', `Go to scene ${index + 1}`);
                segment.addEventListener('click', () => {
                    stopPlaybackLocal();
                    reveal.slide(index);
                });
                progress.append(segment);
            });

            play.setAttribute('aria-label', 'Play presentation automatically');
            play.addEventListener('click', () => {
                if (root.classList.contains('presentation-story--reading')) return;
                if (playing) pausePlayback();
                else if (paused) resumePlayback();
                else startPlayback();
            });
            root.addEventListener('pointerdown', (input) => {
                if ((playing || paused) && !play.contains(input.target)) stopPlaybackLocal();
            });
            root.addEventListener('keydown', () => {
                if (playing || paused) stopPlaybackLocal();
            });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) stopPlaybackLocal();
            });
            reveal.on('slidechanged', update);
            update();
        });
    });
});
