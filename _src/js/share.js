/**
 * Shared post actions.
 *
 * One delegated listener handles server-rendered and progressively appended
 * toolbars. No content, feed, or protocol request is made by this file.
 */
(function () {
    'use strict';

    const bindingKey = 'postActionsBound';
    let nextQrPanelId = 0;

    const PostActions = {
        init() {
            if (document.documentElement.dataset[bindingKey]) return;

            document.documentElement.dataset[bindingKey] = 'true';
            document.addEventListener('click', this.handleClick);
            document.addEventListener('keydown', this.handleKeydown);
        },

        handleClick(event) {
            const qrToggle = event.target.closest('.qr-code-toggle');
            if (qrToggle) {
                event.preventDefault();
                PostActions.toggleQr(qrToggle);
                return;
            }

            const qrSummary = event.target.closest('.qr-code-disclosure > .qr-code-btn');
            if (qrSummary) {
                event.preventDefault();
                const toggle = PostActions.enhanceQrDisclosure(qrSummary.closest('.qr-code-disclosure'));
                if (toggle) PostActions.toggleQr(toggle);
                return;
            }

            const copyButton = event.target.closest('.copy-permalink-btn');
            if (copyButton) {
                event.preventDefault();
                PostActions.copyButton(copyButton);
                return;
            }

            const shareButton = event.target.closest('.web-share-btn');
            if (shareButton) {
                event.preventDefault();
                PostActions.shareButton(shareButton);
            }
        },

        async handleKeydown(event) {
            if (!((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'S')) {
                return;
            }

            event.preventDefault();
            const toolbar = document.querySelector('.post-actions-toolbar[data-post-url]');
            if (toolbar) {
                const url = toolbar.dataset.postUrl;
                await PostActions.shareWithoutButton(url, document.title, '');
                return;
            }

            const canonical = document.querySelector('link[rel="canonical"]');
            if (canonical) {
                await PostActions.shareWithoutButton(canonical.href, document.title, '');
            }
        },

        canonicalUrl(button) {
            const exact = button.dataset.canonicalUrl;
            if (exact) return exact;

            const relative = button.dataset.url || button.getAttribute('href') || '';
            return new URL(relative, window.location.origin).href;
        },

        toolbarFor(button) {
            return button.closest('.post-actions-toolbar');
        },

        setStatus(button, message) {
            const status = this.toolbarFor(button)?.querySelector('.post-action-status');
            if (status) status.textContent = message;
        },

        enhanceQrDisclosure(disclosure) {
            if (!disclosure) return null;
            const summary = disclosure.querySelector(':scope > summary.qr-code-btn');
            const panel = disclosure.querySelector(':scope > .qr-code-panel');
            const controls = disclosure.closest('.post-action-controls');
            if (!summary || !panel || !controls) return null;

            let panelId;
            do {
                panelId = `post-action-qr-${++nextQrPanelId}`;
            } while (document.getElementById(panelId));

            const toggle = document.createElement('button');
            toggle.type = 'button';
            toggle.className = 'qr-code-btn permalink-action-btn qr-code-toggle';
            toggle.title = summary.title;
            toggle.setAttribute('aria-label', summary.getAttribute('aria-label') || summary.title);
            toggle.setAttribute('aria-expanded', 'false');
            toggle.setAttribute('aria-controls', panelId);
            for (const child of summary.childNodes) {
                toggle.append(child.cloneNode(true));
            }

            panel.id = panelId;
            panel.classList.add('post-action-panel-row');
            panel.hidden = true;
            disclosure.replaceWith(toggle);
            controls.insertAdjacentElement('afterend', panel);
            toggle.focus({ preventScroll: true });
            return toggle;
        },

        toggleQr(toggle) {
            const panel = document.getElementById(toggle.getAttribute('aria-controls'));
            if (!panel) return;
            const opening = toggle.getAttribute('aria-expanded') !== 'true';
            toggle.setAttribute('aria-expanded', String(opening));
            panel.hidden = !opening;
        },

        clearFeedback(button) {
            const feedback = button._postActionFeedback;
            if (!feedback) return;
            if (feedback.timeout) {
                window.clearTimeout(feedback.timeout);
                feedback.timeout = null;
            }
            ['copied', 'shared', 'copy-error', 'share-error'].forEach(className => button.classList.remove(className));
            const icon = button.querySelector('.button-icon');
            if (icon) icon.textContent = feedback.icon;
            button.setAttribute('title', feedback.title);
        },

        feedback(button, state, title) {
            const toolbarButtonClasses = ['copied', 'shared', 'copy-error', 'share-error'];
            toolbarButtonClasses.forEach(className => button.classList.remove(className));
            button.classList.add(state);

            const icon = button.querySelector('.button-icon');
            button._postActionFeedback ||= {
                icon: icon?.textContent || '',
                title: button.getAttribute('title') || '',
                timeout: null
            };
            if (button._postActionFeedback.timeout) {
                window.clearTimeout(button._postActionFeedback.timeout);
            }
            if (icon) icon.textContent = state.endsWith('error') ? '✗' : '✓';
            button.setAttribute('title', title);

            button._postActionFeedback.timeout = window.setTimeout(() => {
                toolbarButtonClasses.forEach(className => button.classList.remove(className));
                if (icon) icon.textContent = button._postActionFeedback.icon;
                button.setAttribute('title', button._postActionFeedback.title);
            }, 2200);
        },

        revealUrl(button, url, message) {
            const toolbar = this.toolbarFor(button);
            const fallback = toolbar?.querySelector('.post-action-url-fallback');
            const input = toolbar?.querySelector('.post-action-url-input');
            if (fallback && input) {
                input.value = url;
                fallback.hidden = false;
                input.focus();
                input.select();
            }
            this.setStatus(button, message);
        },

        legacyCopy(url) {
            const textArea = document.createElement('textarea');
            textArea.value = url;
            textArea.setAttribute('readonly', '');
            textArea.style.position = 'fixed';
            textArea.style.left = '-999999px';
            textArea.style.top = '-999999px';
            document.body.appendChild(textArea);
            textArea.focus();
            textArea.select();
            try {
                return document.execCommand('copy');
            } finally {
                textArea.remove();
            }
        },

        async copy(button, url, successMessage) {
            this.clearFeedback(button);
            this.setStatus(button, '');
            if (navigator.clipboard && window.isSecureContext) {
                try {
                    await navigator.clipboard.writeText(url);
                } catch (error) {
                    console.warn('Clipboard access was denied:', error);
                    this.feedback(button, 'copy-error', 'Clipboard access denied');
                    this.revealUrl(button, url, 'Clipboard access was denied. Select and copy the URL below.');
                    return false;
                }
            } else {
                let copied = false;
                try {
                    copied = this.legacyCopy(url);
                } catch (error) {
                    console.warn('Clipboard fallback failed:', error);
                }
                if (!copied) {
                    this.feedback(button, 'copy-error', 'Copy failed');
                    this.revealUrl(button, url, 'Automatic copy is unavailable. Select and copy the URL below.');
                    return false;
                }
            }

            this.feedback(button, 'copied', successMessage || 'Link copied');
            this.setStatus(button, successMessage || 'Link copied to clipboard.');
            return true;
        },

        async copyButton(button) {
            await this.copy(button, this.canonicalUrl(button), 'Link copied to clipboard.');
        },

        metadata(button) {
            const article = button.closest('article.h-entry');
            const titleNode = article?.querySelector('.p-name, .post-title, h1, h2');
            return {
                title: titleNode?.textContent.trim() || document.title,
                url: this.canonicalUrl(button)
            };
        },

        canUseNativeShare(data) {
            if (typeof navigator.share !== 'function') return false;
            if (typeof navigator.canShare !== 'function') return true;
            try {
                return navigator.canShare(data);
            } catch (error) {
                console.warn('Unable to inspect Web Share support:', error);
                return false;
            }
        },

        async shareButton(button) {
            this.clearFeedback(button);
            this.setStatus(button, '');
            const data = this.metadata(button);
            if (!this.canUseNativeShare(data)) {
                await this.copy(button, data.url, 'Sharing is unavailable; link copied to clipboard.');
                return;
            }

            try {
                await navigator.share(data);
                this.feedback(button, 'shared', 'Shared');
                this.setStatus(button, 'Link shared.');
            } catch (error) {
                if (error?.name === 'AbortError') {
                    this.setStatus(button, 'Share canceled.');
                    return;
                }

                console.warn('Native share failed:', error);
                await this.copy(button, data.url, 'Sharing failed; link copied to clipboard instead.');
            }
        },

        async shareWithoutButton(url, title, text) {
            const data = { title, url };
            if (text) data.text = text;
            if (!this.canUseNativeShare(data)) return false;

            try {
                await navigator.share(data);
                return true;
            } catch (error) {
                if (error?.name !== 'AbortError') {
                    console.warn('Native share failed:', error);
                }
                return false;
            }
        }
    };

    window.PostActions = PostActions;
    window.setupCopyToClipboard = () => PostActions.init();
    window.setupWebShare = () => PostActions.init();
    window.shareContent = (relativeUrl) =>
        PostActions.shareWithoutButton(new URL(relativeUrl, window.location.origin).href, document.title, '');
    window.shareCurrentPage = () => {
        const toolbar = document.querySelector('.post-actions-toolbar[data-post-url]');
        const url = toolbar?.dataset.postUrl || document.querySelector('link[rel="canonical"]')?.href || window.location.href;
        return PostActions.shareWithoutButton(url, document.title, '');
    };

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => PostActions.init());
    } else {
        PostActions.init();
    }
})();
