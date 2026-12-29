document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('.presentation-detail--story').forEach((root) => {
        const buttons = Array.from(root.querySelectorAll('.presentation-story-mode'));
        if (buttons.length !== 2) return;

        buttons.forEach((button) => {
            button.addEventListener('click', () => {
                const reading = button.dataset.view === 'reading';
                root.classList.toggle('presentation-story--reading', reading);
                buttons.forEach((candidate) => {
                    candidate.setAttribute('aria-pressed', String(candidate === button));
                });
            });
        });
    });
});
