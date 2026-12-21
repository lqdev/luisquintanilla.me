(() => {
    "use strict";

    const FILTER_PARAMETER = "filter";
    const EMPTY_STATE = "No entries found.";
    const INITIAL_PAGE_SIZE = 20;
    const OLDER_PAGE_SIZE = 100;

    function escapeHtml(value) {
        return String(value)
            .replaceAll("&", "&amp;")
            .replaceAll("<", "&lt;")
            .replaceAll(">", "&gt;")
            .replaceAll('"', "&quot;");
    }

    class TimelinePager {
        constructor(root) {
            this.root = root;
            this.items = root.querySelector("#timelineItems");
            this.initialContent = root.querySelector("#initialContent");
            this.progressiveContent = root.querySelector("#progressiveContent");
            this.emptyState = root.querySelector("#timelineEmpty");
            this.loadSection = root.querySelector("#loadMoreSection");
            this.loadLink = root.querySelector("#loadMoreBtn");
            this.loadingIndicator = root.querySelector("#loadingIndicator");
            this.loadStatus = root.querySelector("#timelineLoadStatus");
            this.fallbackLink = root.querySelector("#timelineFallbackLink");
            this.filterLinks = [...root.querySelectorAll(".filter-btn[data-filter]")];
            this.validFilters = new Set(this.filterLinks.map((link) => link.dataset.filter));
            if (root.dataset.legacyFilter) {
                this.validFilters.add(root.dataset.legacyFilter);
            }
            this.currentFilter = root.dataset.filter || "all";
            this.basePage = Number.parseInt(root.dataset.page || "1", 10);
            this.serverFilter = this.currentFilter;
            this.serverPage = this.basePage;
            this.nextPage = Number.parseInt(root.dataset.page || "1", 10) + 1;
            this.loadedPages = 1;
            this.totalPages = Number.parseInt(root.dataset.totalPages || "1", 10);
            this.totalItems = Number.parseInt(root.dataset.totalItems || "0", 10);
            this.pageCache = new Map();
            this.controller = null;
            this.operationId = 0;
            this.loading = false;
            this.autoUsed = false;
            this.observer = null;
            this.scrollFrame = null;

            this.handleFilterClick = this.handleFilterClick.bind(this);
            this.handleLoadClick = this.handleLoadClick.bind(this);
            this.handlePopState = this.handlePopState.bind(this);
            this.handleScroll = this.handleScroll.bind(this);
        }

        init() {
            if ("scrollRestoration" in history) {
                history.scrollRestoration = "manual";
            }
            this.filterLinks.forEach((link) => {
                link.addEventListener("click", this.handleFilterClick);
            });

            if (this.loadLink) {
                this.loadLink.addEventListener("click", this.handleLoadClick);
            }

            window.addEventListener("popstate", this.handlePopState);
            window.addEventListener("scroll", this.handleScroll, { passive: true });

            const savedState = this.readTimelineState(history.state);
            const requestedFilter = this.filterFromLocation();
            if (savedState) {
                void this.activateFilter(savedState.filter, {
                    history: "none",
                    scrollY: savedState.scrollY,
                    anchorId: savedState.anchorId,
                    anchorTop: savedState.anchorTop,
                    basePage: savedState.basePage,
                    pages: savedState.loadedPages,
                    allowAuto: savedState.loadedPages === 1,
                });
            } else if (window.location.pathname === "/" && requestedFilter !== this.currentFilter) {
                void this.activateFilter(requestedFilter, {
                    history: "none",
                    scrollY: window.scrollY,
                    pages: 1,
                    allowAuto: false,
                });
            } else {
                this.updateActiveFilter(this.currentFilter);
                this.updateEmptyState();
                this.saveHistoryState();
                this.setupAutoLoad();
            }
        }

        filterFromLocation() {
            const requested = new URL(window.location.href).searchParams.get(FILTER_PARAMETER);
            return requested || "all";
        }

        readTimelineState(state) {
            const timeline = state?.timeline;
            if (
                !timeline
                || !this.validFilters.has(timeline.filter)
                || !Number.isInteger(timeline.basePage)
                || timeline.basePage < 1
                || !Number.isInteger(timeline.loadedPages)
                || timeline.loadedPages < 1
                || !Number.isFinite(timeline.scrollY)
                || timeline.scrollY < 0
                || (timeline.anchorId !== undefined && typeof timeline.anchorId !== "string")
                || (timeline.anchorTop !== undefined && !Number.isFinite(timeline.anchorTop))
            ) {
                return null;
            }
            return timeline;
        }

        saveHistoryState(scrollY = window.scrollY) {
            const state = history.state && typeof history.state === "object"
                ? history.state
                : {};
            const anchor = [...this.items.querySelectorAll(".content-card")].find((card) => {
                const bounds = card.getBoundingClientRect();
                return bounds.bottom > 0;
            });
            history.replaceState(
                {
                    ...state,
                    timeline: {
                        filter: this.currentFilter,
                        basePage: this.basePage,
                        loadedPages: this.loadedPages,
                        scrollY,
                        anchorId: anchor?.id || "",
                        anchorTop: anchor?.getBoundingClientRect().top ?? 0,
                    },
                },
                "",
                window.location.href,
            );
        }

        handleFilterClick(event) {
            if (
                event.defaultPrevented
                || event.button !== 0
                || event.metaKey
                || event.ctrlKey
                || event.shiftKey
                || event.altKey
            ) {
                return;
            }

            const filter = event.currentTarget.dataset.filter;
            if (!filter) {
                return;
            }

            event.preventDefault();
            if (
                filter === this.currentFilter
                && this.basePage === 1
                && this.loadedPages === 1
            ) {
                return;
            }

            this.saveHistoryState();
            const label = event.currentTarget.textContent.trim();
            if (this.loadStatus) {
                this.loadStatus.textContent = `Loading ${label}.`;
            }
            void this.activateFilter(filter, {
                history: "push",
                scrollY: window.scrollY,
                pages: 1,
                allowAuto: true,
            });
        }

        handleLoadClick(event) {
            if (
                event.currentTarget.dataset.staticFallback === "true"
                || event.defaultPrevented
                || event.button !== 0
                || event.metaKey
                || event.ctrlKey
                || event.shiftKey
                || event.altKey
            ) {
                return;
            }

            event.preventDefault();
            this.disconnectAutoLoad();
            this.autoUsed = true;
            void this.loadNextPage("explicit");
        }

        async handlePopState(event) {
            const state = this.readTimelineState(event.state);
            const filter = state?.filter || (
                window.location.pathname === "/" ? this.filterFromLocation() : this.serverFilter
            );
            const basePage = state?.basePage || this.serverPage;
            const pages = state?.loadedPages || 1;
            const scrollY = state?.scrollY ?? 0;

            await this.activateFilter(filter, {
                history: "none",
                scrollY,
                anchorId: state?.anchorId || "",
                anchorTop: state?.anchorTop ?? null,
                basePage,
                pages,
                allowAuto: pages === 1,
            });
        }

        handleScroll() {
            if (this.scrollFrame !== null) {
                return;
            }

            this.scrollFrame = requestAnimationFrame(() => {
                this.scrollFrame = null;
                this.saveHistoryState();
                this.checkAutoLoad();
            });
        }

        async activateFilter(filter, options) {
            this.operationId += 1;
            const operationId = this.operationId;
            this.abortPendingRequest();
            this.disconnectAutoLoad();
            this.setLoading(false);

            if (!this.validFilters.has(filter)) {
                this.currentFilter = filter;
                this.updateActiveFilter(filter);
                this.root.dataset.filter = filter;
                this.basePage = 1;
                this.loadedPages = 0;
                this.totalPages = 0;
                this.totalItems = 0;
                this.nextPage = 1;
                this.initialContent.replaceChildren();
                this.progressiveContent.replaceChildren();
                this.updateLoadMore();
                this.updateEmptyState();
                this.clearLoadError();
                this.restoreScroll(options.scrollY, options.anchorId, options.anchorTop);
                this.saveHistoryState(options.scrollY);
                return;
            }

            const controller = new AbortController();
            this.controller = controller;
            try {
                const basePage = Math.max(1, options.basePage || 1);
                const requestedPages = Math.max(1, options.pages || 1);
                const firstPage = await this.fetchPage(filter, basePage, controller.signal);
                const pages = [firstPage];
                const lastPage = Math.min(
                    basePage + requestedPages - 1,
                    firstPage.totalPages,
                );
                for (let page = basePage + 1; page <= lastPage; page += 1) {
                    pages.push(await this.fetchPage(filter, page, controller.signal));
                }

                if (operationId !== this.operationId) {
                    return;
                }

                this.pauseVideos();
                this.currentFilter = filter;
                this.updateActiveFilter(filter);
                this.root.dataset.filter = filter;
                this.renderInitialPage(firstPage);
                pages.slice(1).forEach((data) => this.appendPage(data));
                this.basePage = firstPage.page;
                this.loadedPages = pages.length;
                this.nextPage = firstPage.page + pages.length;
                this.updateLoadMore();
                this.updateEmptyState();
                this.clearLoadError();
                if (this.loadStatus && this.totalItems > 0) {
                    this.loadStatus.textContent =
                        `${this.totalItems} ${this.totalItems === 1 ? "entry" : "entries"} found.`;
                }
                this.restoreScroll(options.scrollY, options.anchorId, options.anchorTop);
                if (options.history === "push") {
                    history.pushState(
                        {
                            ...(history.state && typeof history.state === "object"
                                ? history.state
                                : {}),
                            timeline: {
                                filter,
                                basePage: this.basePage,
                                loadedPages: this.loadedPages,
                                scrollY: options.scrollY,
                            },
                        },
                        "",
                        window.location.href,
                    );
                }
                this.saveHistoryState(options.scrollY);

                this.autoUsed = !options.allowAuto;
                if (options.allowAuto && this.hasNextPage()) {
                    this.setupAutoLoad();
                }
            } catch (error) {
                if (operationId === this.operationId) {
                    this.handleLoadError(error, {
                        message: "Could not load this timeline filter.",
                        href: this.filterLinks.find((link) => link.dataset.filter === filter)?.href || "/",
                    });
                }
            } finally {
                if (operationId === this.operationId) {
                    this.controller = null;
                }
            }
        }

        pauseVideos() {
            this.items.querySelectorAll("video").forEach((video) => video.pause());
        }

        async loadNextPage(source) {
            if (this.loading || !this.hasNextPage()) {
                return;
            }

            this.operationId += 1;
            const operationId = this.operationId;
            const controller = new AbortController();
            this.controller = controller;
            const page = this.nextPage;
            this.setLoading(true);

            try {
                const data = await this.fetchPage(this.currentFilter, page, controller.signal);
                if (operationId !== this.operationId) {
                    return;
                }
                this.appendPage(data);
                this.clearLoadError();
                this.loadedPages += 1;
                this.nextPage = page + 1;
                this.updateLoadMore();
                this.updateEmptyState();
                this.saveHistoryState();
                this.root.dataset.autoAppend =
                    source === "auto" ? "true" : "false";
            } catch (error) {
                if (operationId === this.operationId) {
                    this.handleLoadError(error, {
                        message: "Could not load older entries. Follow the link to open the static page.",
                        href: this.loadLink?.href || "/",
                        loadLinkFallback: true,
                    });
                }
            } finally {
                if (operationId === this.operationId) {
                    this.controller = null;
                    this.setLoading(false);
                }
            }
        }

        async fetchPage(filter, page, signal) {
            const key = `${filter}:${page}`;
            if (this.pageCache.has(key)) {
                return this.pageCache.get(key);
            }

            const path = filter === "all" && page === 1
                ? "/"
                : filter === "featured" && page === 1
                    ? "/featured/"
                    : `/timeline/${encodeURIComponent(filter)}/page/${page}/`;
            const response = await fetch(path, {
                headers: { Accept: "text/html" },
                signal,
            });

            if (!response.ok) {
                throw new Error(`Timeline page request failed with ${response.status}: ${path}`);
            }

            const html = await response.text();
            const pageDocument = new DOMParser().parseFromString(html, "text/html");
            const pageRoot = pageDocument.querySelector('[data-timeline-mode="paged"]');
            if (!pageRoot) {
                throw new Error(`Timeline page did not contain a paged timeline: ${path}`);
            }

            const data = {
                filter: pageRoot.dataset.filter,
                page: Number.parseInt(pageRoot.dataset.page || "", 10),
                pageSize: Number.parseInt(pageRoot.dataset.pageSize || "", 10),
                totalItems: Number.parseInt(pageRoot.dataset.totalItems || "", 10),
                totalPages: Number.parseInt(pageRoot.dataset.totalPages || "", 10),
                items: [...pageDocument.querySelectorAll("#timelineItems .content-card")]
                    .map((card) => {
                        const date = card.dataset.date;
                        const dateKey = card.dataset.dateKey;
                        const displayDate = card.querySelector(".publication-date")?.textContent.trim();
                        const url = card.dataset.url;
                        if (!card.id || !card.dataset.filterKey || !date || !dateKey || !displayDate || !url) {
                            throw new Error(`Timeline page contained an incomplete card: ${path}`);
                        }
                        return {
                            id: card.id,
                            filter: card.dataset.filterKey,
                            date,
                            dateKey,
                            displayDate,
                            url,
                            html: card.outerHTML,
                            groupedHtml: card.outerHTML,
                        };
                    }),
            };
            const itemsBeforePage = page === 1
                ? 0
                : INITIAL_PAGE_SIZE + ((page - 2) * OLDER_PAGE_SIZE);
            const expectedPageSize = page === 1
                ? INITIAL_PAGE_SIZE
                : OLDER_PAGE_SIZE;
            const expectedTotalPages =
                1 + Math.ceil(Math.max(0, data.totalItems - INITIAL_PAGE_SIZE) / OLDER_PAGE_SIZE);
            const expectedItems = Math.min(
                expectedPageSize,
                Math.max(0, data.totalItems - itemsBeforePage),
            );
            if (
                data.filter !== filter
                || data.page !== page
                || !Number.isInteger(data.pageSize)
                || data.pageSize < 1
                || !Number.isInteger(data.totalItems)
                || data.totalItems < 0
                || !Number.isInteger(data.totalPages)
                || data.totalPages < 1
                || data.pageSize !== expectedPageSize
                || data.totalPages !== expectedTotalPages
                || data.page > data.totalPages
                || data.items.length !== expectedItems
            ) {
                throw new Error(`Timeline page document did not match ${key}`);
            }

            this.pageCache.set(key, data);
            return data;
        }

        renderInitialPage(data) {
            this.initialContent.replaceChildren();
            this.progressiveContent.replaceChildren();
            this.totalPages = data.totalPages;
            this.totalItems = data.totalItems;
            this.appendItems(data.items, this.initialContent);
            this.loadedPages = 1;
            this.basePage = data.page;
            this.nextPage = data.page + 1;
        }

        appendPage(data) {
            this.totalPages = data.totalPages;
            this.totalItems = data.totalItems;
            this.appendItems(data.items, this.progressiveContent);
        }

        appendItems(newItems, target) {
            if (this.currentFilter === "all") {
                this.appendChronologicalItems(newItems, target);
                return;
            }

            const html = newItems.map((item) => this.renderCard(item, true)).join("");
            target.insertAdjacentHTML("beforeend", html);
        }

        appendChronologicalItems(newItems, target) {
            const initialGroups = this.items.querySelectorAll(".timeline-date-group");
            let currentGroup = initialGroups.item(initialGroups.length - 1);

            for (const item of newItems) {
                if (
                    !currentGroup
                    || !currentGroup.classList.contains("timeline-date-group")
                    || currentGroup.dataset.dateKey !== item.dateKey
                ) {
                    currentGroup = document.createElement("section");
                    currentGroup.className = "timeline-date-group";
                    currentGroup.dataset.dateKey = item.dateKey;
                    currentGroup.setAttribute("aria-labelledby", `timeline-date-${item.dateKey}`);
                    const heading = document.createElement("h2");
                    heading.className = "timeline-date-heading";
                    heading.id = `timeline-date-${item.dateKey}-${this.items.children.length + 1}`;
                    heading.innerHTML =
                        `<time datetime="${escapeHtml(item.dateKey)}">${escapeHtml(item.displayDate)}</time>`;
                    currentGroup.setAttribute("aria-labelledby", heading.id);
                    currentGroup.append(heading);
                    target.append(currentGroup);
                }

                currentGroup.insertAdjacentHTML("beforeend", this.renderCard(item, false));
            }
        }

        renderCard(item, showDate) {
            return showDate ? (item.html || "") : (item.groupedHtml || item.html || "");
        }

        setupAutoLoad() {
            if (this.autoUsed || !this.hasNextPage() || !("IntersectionObserver" in window)) {
                return;
            }

            this.observer = new IntersectionObserver((entries) => {
                if (!entries.some((entry) => entry.isIntersecting) || this.loading) {
                    return;
                }
                this.triggerAutoLoad();
            }, {
                rootMargin: "160px 0px",
                threshold: 0.01,
            });
            this.observer.observe(this.loadSection);
            requestAnimationFrame(() => this.checkAutoLoad());
        }

        checkAutoLoad() {
            if (this.autoUsed || this.loading || !this.hasNextPage()) {
                return;
            }
            const bounds = this.loadSection?.getBoundingClientRect();
            if (bounds && bounds.top <= window.innerHeight + 160 && bounds.bottom >= 0) {
                this.triggerAutoLoad();
            }
        }

        triggerAutoLoad() {
            if (this.autoUsed || this.loading || !this.hasNextPage()) {
                return;
            }
            this.disconnectAutoLoad();
            this.autoUsed = true;
            void this.loadNextPage("auto");
        }

        disconnectAutoLoad() {
            if (this.observer) {
                this.observer.disconnect();
                this.observer = null;
            }
        }

        hasNextPage() {
            return this.nextPage <= this.totalPages;
        }

        updateLoadMore() {
            if (!this.loadSection || !this.loadLink) {
                return;
            }

            if (!this.hasNextPage()) {
                this.loadSection.hidden = true;
                this.loadLink.removeAttribute("href");
                delete this.loadLink.dataset.page;
                delete this.loadLink.dataset.staticFallback;
                return;
            }

            const base = `/timeline/${encodeURIComponent(this.currentFilter)}/page/${this.nextPage}/`;
            this.loadLink.href = base;
            this.loadLink.dataset.page = String(this.nextPage);
            this.loadSection.hidden = false;
        }

        updateActiveFilter(filter) {
            this.filterLinks.forEach((link) => {
                const active = link.dataset.filter === filter;
                link.classList.toggle("active", active);
                if (active) {
                    link.setAttribute("aria-current", "page");
                } else {
                    link.removeAttribute("aria-current");
                }
            });
        }

        updateEmptyState() {
            if (!this.emptyState) {
                return;
            }
            this.emptyState.textContent = EMPTY_STATE;
            this.emptyState.hidden = this.totalItems > 0;
        }

        clearLoadError() {
            if (this.loadStatus) {
                this.loadStatus.textContent = "";
            }
            if (this.fallbackLink) {
                this.fallbackLink.hidden = true;
                this.fallbackLink.removeAttribute("href");
            }
            if (this.loadLink) {
                delete this.loadLink.dataset.staticFallback;
            }
        }

        setLoading(loading) {
            this.loading = loading;
            if (this.loadingIndicator) {
                this.loadingIndicator.hidden = !loading;
            }
            if (this.loadLink) {
                this.loadLink.setAttribute("aria-disabled", String(loading));
                this.loadLink.tabIndex = loading ? -1 : 0;
            }
        }

        handleLoadError(error, fallback) {
            if (error?.name === "AbortError") {
                return;
            }
            console.error("Timeline load failed", error);
            if (this.loadStatus) {
                this.loadStatus.textContent = fallback.message;
            }
            if (this.fallbackLink) {
                this.fallbackLink.href = fallback.href;
                this.fallbackLink.hidden = Boolean(fallback.loadLinkFallback);
            }
            if (fallback.loadLinkFallback && this.loadLink) {
                this.loadLink.dataset.staticFallback = "true";
            }
            this.updateLoadMore();
        }

        abortPendingRequest() {
            if (this.controller) {
                this.controller.abort();
                this.controller = null;
            }
        }

        restoreScroll(scrollY, anchorId, anchorTop) {
            const restore = () => {
                const root = document.documentElement;
                const previousScrollBehavior = root.style.scrollBehavior;
                root.style.scrollBehavior = "auto";
                requestAnimationFrame(() => {
                    const anchor = anchorId ? document.getElementById(anchorId) : null;
                    const anchorOffset =
                        anchor && Number.isFinite(anchorTop)
                            ? window.scrollY
                              + anchor.getBoundingClientRect().top
                              - anchorTop
                            : scrollY;
                    window.scrollTo({
                        top: Number.isFinite(anchorOffset) ? anchorOffset : 0,
                        behavior: "auto",
                    });
                    requestAnimationFrame(() => {
                        root.style.scrollBehavior = previousScrollBehavior;
                    });
                });
            };
            requestAnimationFrame(restore);
        }

    }

    function initializeBackToTop() {
        const button = document.getElementById("backToTopBtn");
        if (!button) {
            return;
        }

        const updateVisibility = () => {
            button.classList.toggle("visible", window.scrollY > 200);
        };
        let frame = null;

        window.addEventListener("scroll", () => {
            if (frame !== null) {
                return;
            }
            frame = requestAnimationFrame(() => {
                frame = null;
                updateVisibility();
            });
        }, { passive: true });

        button.addEventListener("click", () => {
            const heading = document.querySelector(".timeline-header h1");
            window.scrollTo({
                top: 0,
                behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                    ? "auto"
                    : "smooth",
            });
            if (heading) {
                heading.setAttribute("tabindex", "-1");
                heading.focus({ preventScroll: true });
            }
        });

        updateVisibility();
    }

    function initializeMastheadVideo() {
        const video = document.querySelector("video[data-masthead-autoplay]");
        if (!(video instanceof HTMLVideoElement)) {
            return;
        }

        const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
        const applyMotionPreference = () => {
            if (reducedMotion.matches) {
                const wasPlaying = !video.paused;
                video.pause();
                if (wasPlaying) {
                    video.load();
                }
                video.dataset.autoplayState = "reduced-motion";
                return;
            }

            video.muted = true;
            video.play()
                .then(() => {
                    video.dataset.autoplayState = "playing";
                })
                .catch((error) => {
                    if (error?.name === "NotAllowedError") {
                        video.dataset.autoplayState = "blocked";
                        return;
                    }
                    if (error?.name === "AbortError") {
                        return;
                    }
                    video.dataset.autoplayState = "error";
                    console.error("Could not autoplay masthead video", error);
                });
        };

        applyMotionPreference();
        reducedMotion.addEventListener("change", applyMotionPreference);
    }

    function initializeTimeline() {
        initializeMastheadVideo();
        const root = document.querySelector('[data-timeline-mode="paged"]');
        let pager = null;
        if (root) {
            pager = new TimelinePager(root);
            pager.init();
            window.TimelineInterface = {
                progressive: {
                    loadMoreContent: () => pager.loadNextPage("explicit"),
                },
            };
        }
        initializeBackToTop();
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initializeTimeline, { once: true });
    } else {
        initializeTimeline();
    }
})();
