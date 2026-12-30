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
            let timer = null;
            let playing = false;

            const update = () => {
                const current = reveal.getIndices().h || 0;
                Array.from(progress.children).forEach((segment, index) => {
                    if (index === current) segment.setAttribute('aria-current', 'step');
                    else segment.removeAttribute('aria-current');
                    segment.dataset.complete = String(index < current);
                });
                if (current === scenes.length - 1) stopPlayback();
            };

            const stopPlaybackLocal = () => {
                if (timer !== null) window.clearInterval(timer);
                timer = null;
                playing = false;
                play.textContent = 'Play';
                play.setAttribute('aria-pressed', 'false');
                play.setAttribute('aria-label', 'Play presentation automatically');
                root.removeAttribute('data-story-playing');
            };
            stopPlayback = stopPlaybackLocal;

            const startPlayback = () => {
                if (root.classList.contains('presentation-story--reading')) return;
                if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
                if ((reveal.getIndices().h || 0) >= scenes.length - 1) reveal.slide(0);
                playing = true;
                play.textContent = 'Pause';
                play.setAttribute('aria-pressed', 'true');
                play.setAttribute('aria-label', 'Pause automatic playback');
                root.dataset.storyPlaying = 'true';
                timer = window.setInterval(() => {
                    if ((reveal.getIndices().h || 0) >= scenes.length - 1) stopPlaybackLocal();
                    else reveal.next();
                }, 6000);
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
                playing ? stopPlaybackLocal() : startPlayback();
            });
            root.addEventListener('pointerdown', (input) => {
                if (playing && !play.contains(input.target)) stopPlaybackLocal();
            });
            root.addEventListener('keydown', () => {
                if (playing) stopPlaybackLocal();
            });
            document.addEventListener('visibilitychange', () => {
                if (document.hidden) stopPlaybackLocal();
            });
            reveal.on('slidechanged', update);
            update();
        });
    });
});
