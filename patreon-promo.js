/* Milk Mondays book promotion.
   Reuses the existing reader promo treatment and only appears while an article is being read. */
(function () {
    'use strict';

    var SESSION_PREFIX = 'mm_book_promo_seen_v1:';
    var MAX_SHOWS_PER_ARTICLE = 3;
    var READ_THRESHOLDS = [0.22, 0.52, 0.82];
    var MIN_READING_TIME_MS = 4000;
    var MIN_INTERVAL_BETWEEN_SHOWS_MS = 12000;
    var FALLBACK_INTERVAL_MS = 22000;

    var articleModal;
    var modalPanel;
    var modalBody;
    var promo;
    var activeArticleBody = null;
    var activeArticleKey = '';
    var articleStartedAt = 0;
    var initialModalScroll = 0;
    var initialPanelScroll = 0;
    var lastShownAt = 0;
    var lastShownProgress = 0;
    var lastShownScroll = 0;
    var showsForArticle = 0;
    var hasScrolled = false;

    function storageKey(articleKey) {
        return SESSION_PREFIX + articleKey;
    }

    function readShowCount(articleKey) {
        try {
            return Math.min(MAX_SHOWS_PER_ARTICLE, Math.max(0, parseInt(window.sessionStorage.getItem(storageKey(articleKey)), 10) || 0));
        } catch (error) {
            return 0;
        }
    }

    function saveShowCount(articleKey, count) {
        try {
            window.sessionStorage.setItem(storageKey(articleKey), String(count));
        } catch (error) {}
    }

    function buildPromo() {
        var bookUrl = 'https://a.co/d/0cX5cAZE';
        var coverUrl = 'https://m.media-amazon.com/images/W/BW_MEDIAX_AVIF_MEASUREMENT_1306696-T4/images/I/611HIHkIXSL._AC_UL900_SY900_QL70_.jpg';

        promo = document.createElement('aside');
        promo.id = 'mm-patreon-promo';
        promo.setAttribute('aria-label', 'Milk Mondays book');
        promo.setAttribute('aria-hidden', 'true');
        promo.innerHTML =
            '<button class="mm-patreon-promo__close" type="button" aria-label="Close book promotion">' +
                '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">' +
                    '<line x1="18" y1="6" x2="6" y2="18"></line>' +
                    '<line x1="6" y1="6" x2="18" y2="18"></line>' +
                '</svg>' +
            '</button>' +
            '<span class="mm-patreon-promo__label">MILK MONDAYS’ FIRST BOOK</span>' +
            '<div class="mm-patreon-promo__rule" aria-hidden="true"></div>' +
            '<div class="mm-patreon-promo__book-row">' +
                '<a class="mm-patreon-promo__cover-link" href="' + bookUrl + '" target="_blank" rel="noopener noreferrer" tabindex="-1" aria-hidden="true">' +
                    '<img class="mm-patreon-promo__cover" src="' + coverUrl + '" alt="" loading="eager">' +
                '</a>' +
                '<h2 class="mm-patreon-promo__title">psst... you’re missing out on something good.</h2>' +
            '</div>' +
            '<p class="mm-patreon-promo__description"><em>She Has a Point.</em>, Milk Mondays’ first book, is live on Amazon now. Inside: pop culture, romance, fashion and interactive pages for your downtime.</p>' +
            '<div class="mm-patreon-promo__actions">' +
                '<a class="mm-patreon-promo__cta" href="' + bookUrl + '" target="_blank" rel="noopener noreferrer">' +
                    'Go on, take a peek. I think you’ll like what’s inside.' +
                    '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17 17 7M7 7h10v10"/></svg>' +
                '</a>' +
            '</div>';

        document.body.appendChild(promo);

        promo.querySelector('.mm-patreon-promo__close').addEventListener('click', hidePromo);
        promo.querySelector('.mm-patreon-promo__cta').addEventListener('click', hidePromo);
        promo.querySelector('.mm-patreon-promo__cover-link').addEventListener('click', hidePromo);
    }

    function showPromo(progress, scrollTop) {
        if (!promo || showsForArticle >= MAX_SHOWS_PER_ARTICLE) return;
        showsForArticle += 1;
        saveShowCount(activeArticleKey, showsForArticle);
        lastShownAt = Date.now();
        lastShownProgress = progress;
        lastShownScroll = scrollTop;
        promo.setAttribute('aria-hidden', 'false');
        promo.classList.add('mm-patreon-promo--visible');
    }

    function hidePromo() {
        if (!promo) return;
        promo.classList.remove('mm-patreon-promo--visible');
        promo.setAttribute('aria-hidden', 'true');
    }

    function articleIsOpen() {
        return Boolean(
            articleModal &&
            articleModal.classList.contains('open') &&
            activeArticleBody &&
            activeArticleBody.isConnected
        );
    }

    function visibleReadingProgress(scrollContainer) {
        if (!activeArticleBody || !scrollContainer) return 0;

        var bodyRect = activeArticleBody.getBoundingClientRect();
        var containerRect = scrollContainer.getBoundingClientRect();
        var viewportBottom = Math.min(containerRect.bottom, window.innerHeight);

        if (!bodyRect.height) return 0;
        return Math.max(0, Math.min(1, (viewportBottom - bodyRect.top) / bodyRect.height));
    }

    function handleReaderScroll(event) {
        if (!articleIsOpen() || showsForArticle >= MAX_SHOWS_PER_ARTICLE) return;

        var scrollContainer = event.currentTarget;
        var startingScroll = scrollContainer === modalPanel ? initialPanelScroll : initialModalScroll;
        var currentScroll = scrollContainer.scrollTop;

        if (Math.abs(currentScroll - startingScroll) > 16) {
            hasScrolled = true;
        }

        var now = Date.now();
        if (!hasScrolled || now - articleStartedAt < MIN_READING_TIME_MS) return;

        var progress = visibleReadingProgress(scrollContainer);
        var threshold = READ_THRESHOLDS[showsForArticle];
        if (progress < threshold) return;

        if (showsForArticle > 0) {
            var advancedEnough = progress >= lastShownProgress + 0.12 &&
                now - lastShownAt >= MIN_INTERVAL_BETWEEN_SHOWS_MS;
            var laterInReading = now - lastShownAt >= FALLBACK_INTERVAL_MS &&
                Math.abs(currentScroll - lastShownScroll) > 24;
            if (!advancedEnough && !laterInReading) return;
        }

        showPromo(progress, currentScroll);
    }

    function refreshActiveArticle() {
        var nextArticleBody = modalBody ? modalBody.querySelector('#reader-body-content') : null;
        var saveButton = modalBody ? modalBody.querySelector('#modal-save-btn') : null;
        var nextArticleKey = saveButton ? saveButton.getAttribute('data-id') : '';

        if (nextArticleBody === activeArticleBody && nextArticleKey === activeArticleKey) return;

        hidePromo();
        activeArticleBody = nextArticleBody;
        activeArticleKey = nextArticleKey || (modalBody && modalBody.querySelector('.reader-title') ? modalBody.querySelector('.reader-title').textContent : 'article');
        showsForArticle = readShowCount(activeArticleKey);
        articleStartedAt = Date.now();
        initialModalScroll = articleModal ? articleModal.scrollTop : 0;
        initialPanelScroll = modalPanel ? modalPanel.scrollTop : 0;
        lastShownAt = 0;
        lastShownProgress = 0;
        lastShownScroll = 0;
        hasScrolled = false;
    }

    function initialise() {
        articleModal = document.getElementById('article-modal');
        modalPanel = document.getElementById('modal-panel');
        modalBody = document.getElementById('modal-body');

        if (!articleModal || !modalPanel || !modalBody) return;

        buildPromo();

        articleModal.addEventListener('scroll', handleReaderScroll, { passive: true });
        modalPanel.addEventListener('scroll', handleReaderScroll, { passive: true });

        new MutationObserver(refreshActiveArticle).observe(modalBody, {
            childList: true,
            subtree: true
        });

        new MutationObserver(function () {
            if (!articleModal.classList.contains('open')) hidePromo();
            refreshActiveArticle();
        }).observe(articleModal, {
            attributes: true,
            attributeFilter: ['class']
        });

        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && promo.classList.contains('mm-patreon-promo--visible')) {
                event.preventDefault();
                event.stopImmediatePropagation();
                hidePromo();
            }
        }, true);

        refreshActiveArticle();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initialise, { once: true });
    } else {
        initialise();
    }
}());
