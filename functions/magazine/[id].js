// Article metadata is public; the article body is served only after server authentication.
import {findPost,fullPost} from '../_private/posts.js';
import {session,responseHeaders} from '../_private/reader-auth.js';
const FALLBACK_IMAGE = '/android-chrome-512x512.png';
const SITE_NAME = 'Milk Mondays';
const DEFAULT_DESCRIPTION =
  'A collection of everyday things. Skincare, fashion, and pop culture — curated for the modern archive.';

export async function onRequestGet(context) {
  return handleArticleRequest(context);
}

export async function onRequestHead(context) {
  return handleArticleRequest(context);
}

async function handleArticleRequest(context) {
  const { request, env, params } = context;
  const url = new URL(request.url);
  const articleId = params && params.id ? String(params.id) : '';

  let post = findPost(articleId);
  if (!post) return notFoundResponse(request.method);
  let verified = false;
  try { verified = !!await session(env, request); } catch { /* fail closed */ }
  if (verified) { try { post=await fullPost(env,articleId); } catch { return serviceUnavailableResponse(request.method); } }
  const shellRes = await env.ASSETS.fetch(new URL(verified ? '/magazine' : '/gate-form', url.origin));
  if (!shellRes.ok) return serviceUnavailableResponse(request.method);

  const canonicalUrl = url.origin + '/magazine/' + encodeURIComponent(articleId);
  const pageTitle = post.title + ' — ' + SITE_NAME;
  const pageDescription = post.subtitle || DEFAULT_DESCRIPTION;
  const pageImage = absoluteUrl(post.shareImage || post.coverImage || FALLBACK_IMAGE, url.origin);
  const publishedTime = post.date || '';
  const modifiedTime = post.dateModified || post.updated || publishedTime;
  const articleSection = post.category || '';
  const articleTags = Array.isArray(post.tags) ? post.tags.filter(Boolean) : [];
  const serverArticleHtml = verified ? buildServerArticleHtml(post) : "";

  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: canonicalUrl,
    headline: post.title,
    description: pageDescription,
    image: [pageImage],
    datePublished: publishedTime,
    dateModified: modifiedTime,
    articleSection: articleSection,
    keywords: articleTags.join(', '),
    isAccessibleForFree: true,
    author: {
      '@type': 'Person',
      name: 'Preksha Thoriya',
      url: url.origin + '/',
    },
    publisher: {
      '@type': 'Organization',
      name: SITE_NAME,
      url: url.origin + '/',
      logo: {
        '@type': 'ImageObject',
        url: url.origin + '/android-chrome-512x512.png',
      },
    },
  };

  const extraHeadTags =
    (publishedTime ? '<meta property="article:published_time" content="' + escAttr(publishedTime) + '">' : '') +
    (modifiedTime ? '<meta property="article:modified_time" content="' + escAttr(modifiedTime) + '">' : '') +
    (articleSection ? '<meta property="article:section" content="' + escAttr(articleSection) + '">' : '') +
    articleTags.map(function (tag) {
      return '<meta property="article:tag" content="' + escAttr(tag) + '">';
    }).join('') +
    '<meta name="author" content="Preksha Thoriya">' +
    '<meta property="og:image:alt" content="' + escAttr(post.title) + '">' +
    '<meta name="twitter:image:alt" content="' + escAttr(post.title) + '">' +
    '<script type="application/ld+json">' + safeJson(articleSchema) + '</script>' +
    (verified ? '<script>window.__mmArticleId = ' + safeJson(articleId) +
      '; window.__mmServerArticle = true;</script>' :
      '<meta name="description" content="' + escAttr(pageDescription) + '">' +
      '<link rel="canonical" href="' + escAttr(canonicalUrl) + '">' +
      '<meta property="og:type" content="article">' +
      '<meta property="og:title" content="' + escAttr(pageTitle) + '">' +
      '<meta property="og:description" content="' + escAttr(pageDescription) + '">' +
      '<meta property="og:image" content="' + escAttr(pageImage) + '">' +
      '<meta property="og:url" content="' + escAttr(canonicalUrl) + '">' +
      '<meta name="twitter:card" content="summary_large_image">' +
      '<meta name="twitter:title" content="' + escAttr(pageTitle) + '">' +
      '<meta name="twitter:description" content="' + escAttr(pageDescription) + '">' +
      '<meta name="twitter:image" content="' + escAttr(pageImage) + '">' +
      '<script>window.__mmGateRedirect = ' + safeJson('/magazine/' + encodeURIComponent(articleId)) + ';</script>');

  const rewriter = new HTMLRewriter()
    .on('title', {
      element: function (el) {
        el.setInnerContent(pageTitle);
      },
    })
    .on('meta[name="description"]', {
      element: function (el) {
        el.setAttribute('content', pageDescription);
      },
    })
    .on('link[rel="canonical"]', setAttribute('href', canonicalUrl))
    .on('meta[property="og:type"]', setAttribute('content', 'article'))
    .on('meta[property="og:site_name"]', setAttribute('content', SITE_NAME))
    .on('meta[property="og:title"]', setAttribute('content', pageTitle))
    .on('meta[property="og:description"]', setAttribute('content', pageDescription))
    .on('meta[property="og:image"]', setAttribute('content', pageImage))
    .on('meta[property="og:image:secure_url"]', setAttribute('content', pageImage))
    .on('meta[property="og:url"]', setAttribute('content', canonicalUrl))
    .on('meta[name="twitter:card"]', setAttribute('content', 'summary_large_image'))
    .on('meta[name="twitter:title"]', setAttribute('content', pageTitle))
    .on('meta[name="twitter:description"]', setAttribute('content', pageDescription))
    .on('meta[name="twitter:image"]', setAttribute('content', pageImage))
    .on('#article-modal', {
      element: function (el) {
        const currentClass = el.getAttribute('class') || '';
        if (!/(^|\s)open(\s|$)/.test(currentClass)) {
          el.setAttribute('class', (currentClass + ' open').trim());
        }
      },
    })
    .on('#modal-body', {
      element: function (el) {
        el.setInnerContent(serverArticleHtml, { html: true });
      },
    })
    .on('head', {
      element: function (el) {
        el.append(extraHeadTags, { html: true });
      },
    });

  const rewritten = rewriter.transform(shellRes);

  return new Response(request.method === 'HEAD' ? null : rewritten.body, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=UTF-8',
      ...responseHeaders,
      'Link': '<' + canonicalUrl + '>; rel="canonical"',
      'X-Robots-Tag': 'index, follow',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function buildServerArticleHtml(post) {
  const rawBody = addLegacyImages(post);
  const bodyHtml = buildBodyHtml(rawBody);
  const image = post.coverImage || '';
  const date = formatDisplayDate(post.date);

  return '<header class="reader-header">' +
    '<span class="tag pink">' + escapeHtml(post.category || '') + '</span>' +
    '<h1 class="reader-title">' + escapeHtml(post.title || '') + '</h1>' +
    (date ? '<time class="reader-date" datetime="' + escAttr(post.date) + '">' + escapeHtml(date) + '</time>' : '') +
    '</header>' +
    (image ? '<img class="reader-hero" src="' + escAttr(image) + '" alt="' + escAttr(post.title || '') + '" loading="eager">' : '') +
    '<div class="reader-body" id="reader-body-content">' + bodyHtml + '</div>';
}

function addLegacyImages(post) {
  let rawBody = String(post.body || '');
  if (!(post.image2 || post.image3) || rawBody.indexOf('[IMG|') !== -1) {
    return rawBody;
  }

  const images = [post.image2, post.image3].filter(Boolean);
  const sides = ['right', 'left'];
  const afterParagraph = [2, 5];
  const lines = rawBody.split('\n');
  const output = [];
  let paragraphCount = 0;
  let imageIndex = 0;

  lines.forEach(function (line) {
    output.push(line);
    const text = line.trim();
    if (text && text.charAt(0) !== '>') {
      paragraphCount += 1;
      if (imageIndex < images.length && paragraphCount === afterParagraph[imageIndex]) {
        output.push('[IMG|' + images[imageIndex] + '|' + sides[imageIndex] + '|medium]');
        imageIndex += 1;
      }
    }
  });

  while (imageIndex < images.length) {
    output.push('[IMG|' + images[imageIndex] + '|' + sides[imageIndex] + '|medium]');
    imageIndex += 1;
  }

  return output.join('\n');
}

function buildBodyHtml(raw) {
  if (!raw) return '<p>Content not available.</p>';

  let hasFloat = false;
  const imagePattern = /^\[IMG\|([^|\[\]]+)\|(left|right)\|(small|medium|large)\]$/i;
  const parts = String(raw).split('\n').map(function (line) {
    const text = line.trim();
    if (!text) return '';

    const image = text.match(imagePattern);
    if (image) {
      const src = image[1].trim();
      if (!src) return '';
      hasFloat = true;
      return '<figure class="body-float-img body-float-' + image[2].toLowerCase() +
        ' body-float-' + image[3].toLowerCase() + '">' +
        '<img src="' + escAttr(src) + '" alt="" loading="lazy">' +
        '</figure>';
    }

    if (/^<h2>[^<>]+<\/h2>$/.test(text)) {
        return preserveEditorialInlineHtml(text);
    }

    if (text.charAt(0) === '>') {
      return '<blockquote>' + preserveEditorialInlineHtml(text.slice(1).trim()) + '</blockquote>';
    }
    return '<p>' + preserveEditorialInlineHtml(text) + '</p>';
  });

  const html = parts.join('');
  return hasFloat ? html + '<div class="body-float-clear"></div>' : html;
}

function preserveEditorialInlineHtml(value) {
  return String(value).replace(/&(?![a-zA-Z]+;|#\d+;)/g, '&amp;');
}

function formatDisplayDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}

function setAttribute(name, value) {
  return {
    element: function (el) {
      el.setAttribute(name, value);
    },
  };
}

function absoluteUrl(value, origin) {
  try {
    return new URL(value, origin).href;
  } catch (error) {
    return origin + FALLBACK_IMAGE;
  }
}

function safeJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function notFoundResponse(method) {
  const body = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="robots" content="noindex, nofollow"><title>Article not found — ' + SITE_NAME + '</title>' +
    '</head><body><h1>Article not found</h1><p><a href="/magazine">Return to the magazine</a></p></body></html>';

  return new Response(method === 'HEAD' ? null : body, {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=UTF-8',
      'Cache-Control': 'public, max-age=60',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function serviceUnavailableResponse(method) {
  const body = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="robots" content="noindex, nofollow"><title>Temporarily unavailable — ' + SITE_NAME + '</title>' +
    '</head><body><h1>Temporarily unavailable</h1><p>Please try again shortly.</p></body></html>';

  return new Response(method === 'HEAD' ? null : body, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=UTF-8',
      'Cache-Control': 'no-store',
      'Retry-After': '300',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}

function escAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtml(value) {
  return escAttr(value)
    .replace(/'/g, '&#39;');
}
