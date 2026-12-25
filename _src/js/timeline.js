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
            this.filterLinks = [...root.querySelectorAll(".filter-btn[data-filter]")];
            this.validFilters = new Set(this.filterLinks.map((link) => link.dataset.filter));
            this.currentFilter = root.dataset.filter || "all";
            this.basePage = Number.parseInt(root.dataset.page || "1", 10);
            this.nextPage = Number.parseInt(root.dataset.page || "1", 10) + 1;
            this.loadedPages = 1;
            this.totalPages = Number.parseInt(root.dataset.totalPages || "1", 10);
            this.totalItems = Number.parseInt(root.dataset.totalItems || "0", 10);
            this.pageCache = new Map();
            this.controller = null;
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

            const requestedFilter = this.filterFromLocation();
            if (window.location.pathname === "/" && requestedFilter !== this.currentFilter) {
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
            if (!filter || filter === "featured") {
                return;
            }

            event.preventDefault();
            if (filter === this.currentFilter && window.location.pathname === "/") {
                window.scrollTo({ top: 0, behavior: this.prefersReducedMotion() ? "auto" : "smooth" });
                return;
            }

            this.saveHistoryState();
            const url = new URL(window.location.href);
            url.pathname = "/";
            if (filter === "all") {
                url.searchParams.delete(FILTER_PARAMETER);
            } else {
                url.searchParams.set(FILTER_PARAMETER, filter);
            }

            history.pushState(
                {
                    timeline: {
                        filter,
                        basePage: 1,
                        loadedPages: 1,
                        scrollY: 0,
                    },
                },
                "",
                `${url.pathname}${url.search}${url.hash}`,
            );

            void this.activateFilter(filter, {
                history: "none",
                scrollY: 0,
                pages: 1,
                allowAuto: true,
            });
        }

        handleLoadClick(event) {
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

            event.preventDefault();
            this.disconnectAutoLoad();
            this.autoUsed = true;
            void this.loadNextPage("explicit");
        }

        async handlePopState(event) {
            const state = event.state?.timeline;
            const filter = state?.filter || this.filterFromLocation();
            const basePage = Math.max(1, Number.parseInt(state?.basePage || "1", 10));
            const pages = Math.max(1, Number.parseInt(state?.loadedPages || "1", 10));
            const scrollY = Number.isFinite(state?.scrollY) ? state.scrollY : 0;

            await this.activateFilter(filter, {
                history: "none",
                scrollY,
                anchorId: state?.anchorId || "",
                anchorTop: Number.isFinite(state?.anchorTop) ? state.anchorTop : null,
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
            this.abortPendingRequest();
            this.disconnectAutoLoad();
            this.currentFilter = filter;
            this.updateActiveFilter(filter);
            this.basePage = Math.max(1, options.basePage || 1);
            this.loadedPages = 0;
            this.nextPage = this.basePage;
            this.totalPages = 0;
            this.totalItems = 0;
            this.root.dataset.filter = filter;
            this.initialContent.replaceChildren();
            this.progressiveContent.replaceChildren();
            this.setLoading(false);

            if (!this.validFilters.has(filter) || filter === "featured") {
                this.showEmptyState();
                this.updateLoadMore();
                this.restoreScroll(options.scrollY, options.anchorId, options.anchorTop);
                this.saveHistoryState(options.scrollY);
                return;
            }

            try {
                const requestedPages = Math.max(1, options.pages || 1);
                const firstPage = await this.fetchPage(filter, this.basePage);
                this.renderInitialPage(firstPage);
                const lastPage = Math.min(
                    this.basePage + requestedPages - 1,
                    firstPage.totalPages,
                );
                for (let page = this.basePage + 1; page <= lastPage; page += 1) {
                    const data = await this.fetchPage(filter, page);
                    this.appendPage(data);
                }

                this.loadedPages = lastPage - this.basePage + 1;
                this.nextPage = this.basePage + this.loadedPages;
                this.updateLoadMore();
                this.updateEmptyState();
                this.restoreScroll(options.scrollY, options.anchorId, options.anchorTop);
                this.saveHistoryState(options.scrollY);

                this.autoUsed = !options.allowAuto;
                if (options.allowAuto && this.hasNextPage()) {
                    this.setupAutoLoad();
                }
            } catch (error) {
                this.handleLoadError(error);
            }
        }

        async loadNextPage(source) {
            if (this.loading || !this.hasNextPage()) {
                return;
            }

            const page = this.nextPage;
            this.setLoading(true);

            try {
                const data = await this.fetchPage(this.currentFilter, page);
                this.appendPage(data);
                this.loadedPages += 1;
                this.nextPage = page + 1;
                this.updateLoadMore();
                this.updateEmptyState();
                this.saveHistoryState();
                this.root.dataset.autoAppend =
                    source === "auto" ? "true" : "false";
            } catch (error) {
                this.handleLoadError(error);
            } finally {
                this.setLoading(false);
            }
        }

        async fetchPage(filter, page) {
            const key = `${filter}:${page}`;
            if (this.pageCache.has(key)) {
                return this.pageCache.get(key);
            }

            this.controller = new AbortController();
            const path = filter === "all" && page === 1
                ? "/"
                : `/timeline/${encodeURIComponent(filter)}/page/${page}/`;
            const response = await fetch(path, {
                headers: { Accept: "text/html" },
                signal: this.controller.signal,
            });
            this.controller = null;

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

        showEmptyState() {
            if (this.emptyState) {
                this.emptyState.textContent = EMPTY_STATE;
                this.emptyState.hidden = false;
            }
            this.totalItems = 0;
            this.totalPages = 0;
            this.nextPage = 1;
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

        handleLoadError(error) {
            if (error?.name === "AbortError") {
                return;
            }
            console.error("Timeline load failed", error);
            if (this.loadStatus) {
                this.loadStatus.textContent =
                    "Could not load older entries. Use the link to open the static page.";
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

        prefersReducedMotion() {
            return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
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

    function initializeTimeline() {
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
