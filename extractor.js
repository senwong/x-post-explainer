(function () {
  'use strict';

  function extractTextWithEmoji(el) {
    if (!el) return '';
    const clone = el.cloneNode(true);
    // Replace emoji <img> with their alt text
    clone.querySelectorAll('img[alt]').forEach((img) => {
      const alt = img.getAttribute('alt') || '';
      img.replaceWith(document.createTextNode(alt));
    });
    return (clone.innerText || clone.textContent || '').trim();
  }

  function isExcluded(el, excludeContainer) {
    return Boolean(excludeContainer && excludeContainer.contains(el));
  }

  function parseAuthorLines(rawText) {
    const raw = (rawText || '').split('\n').map((s) => s.trim()).filter(Boolean);
    const handle = raw.find((s) => /^@[A-Za-z0-9_]+$/.test(s)) || raw.find((s) => s.startsWith('@')) || '';
    const name = raw.find((s) => s !== handle && !s.startsWith('@') && s !== '·') || '';
    if (name && handle) return `${name} (${handle})`;
    return name || handle;
  }

  function extractAuthor(container, excludeContainer = null) {
    if (!container) return '';

    // 1. Legacy X DOM: [data-testid="User-Name"]
    const userEls = Array.from(container.querySelectorAll('[data-testid="User-Name"]'));
    const legacyUserEl = userEls.find((el) => !isExcluded(el, excludeContainer));
    if (legacyUserEl) {
      return parseAuthorLines(legacyUserEl.innerText);
    }

    // 2. New X DOM (timeline / reply / quoted tweet): .x-middot-group
    const middotEls = Array.from(container.querySelectorAll('.x-middot-group'));
    const middotEl = middotEls.find((el) => !isExcluded(el, excludeContainer));
    if (middotEl) {
      const parsed = parseAuthorLines(middotEl.innerText);
      if (parsed) return parsed;
    }

    // 3. New X DOM (focal status tweet header without .x-middot-group)
    const nameEl = Array.from(container.querySelectorAll('div[dir="auto"]:not([lang])'))
      .find((el) => !isExcluded(el, excludeContainer) && (el.innerText || '').trim());
    const name = (nameEl?.innerText || '').trim();

    const handleLink = Array.from(container.querySelectorAll('a[href^="/"]'))
      .find((el) => !isExcluded(el, excludeContainer) && /^@[A-Za-z0-9_]+$/.test((el.innerText || '').trim()));
    let handle = (handleLink?.innerText || '').trim();

    if (!handle) {
      const avatar = Array.from(container.querySelectorAll('img[src*="/profile_images/"][alt^="@"]'))
        .find((el) => !isExcluded(el, excludeContainer));
      handle = (avatar?.getAttribute('alt') || '').trim();
    }

    if (name && handle) return `${name} (${handle})`;
    return name || handle;
  }

  function extractMainTextElement(container, excludeContainer = null) {
    if (!container) return null;

    // 1. Legacy X DOM
    const legacyEls = Array.from(container.querySelectorAll('[data-testid="tweetText"]'));
    const legacyEl = legacyEls.find((el) => !isExcluded(el, excludeContainer));
    if (legacyEl) return legacyEl;

    // 2. New X DOM: tweet body has both lang and dir="auto"
    const langEls = Array.from(container.querySelectorAll('[lang][dir="auto"]'));
    const langEl = langEls.find((el) => !isExcluded(el, excludeContainer) && (el.innerText || '').trim());
    return langEl || null;
  }

  function normalizeImageUrl(src) {
    if (!src) return '';
    try {
      const u = new URL(src);
      if (u.hostname.includes('twimg.com') && u.pathname.includes('/media/')) {
        u.searchParams.set('name', 'medium');
        return u.toString();
      }
      return src;
    } catch (_) {
      return src;
    }
  }

  function isTweetMediaUrl(src) {
    if (!src || src.includes('/emoji/') || src.includes('/profile_images/')) return false;
    return (
      src.includes('pbs.twimg.com/media/') ||
      src.includes('pbs.twimg.com/card_img/') ||
      src.includes('pbs.twimg.com/tweet_video_thumb/') ||
      src.includes('pbs.twimg.com/ext_tw_video_thumb/') ||
      src.includes('pbs.twimg.com/amplify_video_thumb/')
    );
  }

  function extractImages(container, excludeContainer) {
    if (!container) return [];
    const urls = [];
    const seen = new Set();
    const legacyImgs = container.querySelectorAll('[data-testid="tweetPhoto"] img, [data-testid="card.layoutLarge.media"] img');
    const imgs = legacyImgs.length > 0 ? legacyImgs : container.querySelectorAll('img[src*="pbs.twimg.com/"]');
    imgs.forEach((img) => {
      if (isExcluded(img, excludeContainer)) return;
      const src = img.getAttribute('src') || '';
      if (legacyImgs.length > 0) {
        if (!src || src.includes('/emoji/') || src.includes('/profile_images/')) return;
      } else if (!isTweetMediaUrl(src)) {
        return;
      }
      const normalized = normalizeImageUrl(src);
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    });
    return urls;
  }

  function findQuoteContainer(article) {
    // 1. New X DOM: quoted tweet is rendered as a nested <article> inside a [role="link"] card
    const nestedArticle = article.querySelector('article');
    if (nestedArticle && nestedArticle !== article) {
      const quoteCard = nestedArticle.closest('[role="link"]');
      if (quoteCard && article.contains(quoteCard) && quoteCard !== article) {
        return quoteCard;
      }
      return nestedArticle;
    }

    // 2. Legacy X DOM: quoted tweet inside a role="link" or tabindex="0" card within the article
    const allTexts = Array.from(article.querySelectorAll('[data-testid="tweetText"]'));
    const allUsers = Array.from(article.querySelectorAll('[data-testid="User-Name"]'));

    if (allUsers.length > 1) {
      const secondUser = allUsers[1];
      const quoteCard = secondUser.closest('[role="link"], div[tabindex="0"]');
      if (quoteCard && article.contains(quoteCard) && quoteCard !== article) {
        return quoteCard;
      }
      return secondUser.parentElement?.parentElement?.parentElement || null;
    }

    if (allTexts.length > 1) {
      const secondText = allTexts[1];
      const quoteCard = secondText.closest('[role="link"], div[tabindex="0"]');
      if (quoteCard && article.contains(quoteCard) && quoteCard !== article) {
        return quoteCard;
      }
    }

    return null;
  }

  function extractTweetId(article, excludeContainer = null, mainText = '') {
    const statusLinks = Array.from(article.querySelectorAll('a[href*="/status/"]'))
      .filter((el) => !isExcluded(el, excludeContainer));

    const timeLink = statusLinks.find((el) => el.querySelector('time'));
    const exactPermalink = statusLinks.find((el) => /^\/[^/]+\/status\/\d+$/.test(el.getAttribute('href') || ''));
    const link = timeLink || exactPermalink || statusLinks[0];

    if (link) {
      const href = link.getAttribute('href') || '';
      const match = href.match(/\/status\/(\d+)/);
      if (match) return match[1];
    }
    const textSnippet = (mainText || extractTextWithEmoji(extractMainTextElement(article, excludeContainer))).slice(0, 40);
    return `tweet-${Date.now()}-${textSnippet.length}`;
  }

  function extractCardText(article, quoteContainer, mainTextEl) {
    // 1. Legacy X DOM
    const cardEl = article.querySelector('[data-testid="card.wrapper"]');
    if (cardEl && !isExcluded(cardEl, quoteContainer)) {
      return (cardEl.innerText || '').trim().replace(/\n+/g, ' | ');
    }

    // 2. New X DOM: external t.co link cards outside the main tweet text
    const extLinks = Array.from(article.querySelectorAll('a[href^="https://t.co/"]'))
      .filter((el) => !isExcluded(el, quoteContainer) && (!mainTextEl || !mainTextEl.contains(el)));
    const texts = [];
    const seen = new Set();
    for (const a of extLinks) {
      const t = (a.innerText || '').trim().replace(/\n+/g, ' | ');
      if (t && !seen.has(t)) {
        seen.add(t);
        texts.push(t);
      }
    }
    return texts.join(' | ');
  }

  function extractSingleTweet(article) {
    const quoteContainer = findQuoteContainer(article);

    const author = extractAuthor(article, quoteContainer);
    const mainTextEl = extractMainTextElement(article, quoteContainer);
    const text = extractTextWithEmoji(mainTextEl);
    const cardText = extractCardText(article, quoteContainer, mainTextEl);
    const images = extractImages(article, quoteContainer);

    // Quoted tweet
    let quoted = null;
    if (quoteContainer) {
      const qTarget = quoteContainer.tagName === 'ARTICLE'
        ? quoteContainer
        : (quoteContainer.querySelector('article') || quoteContainer);
      const qAuthor = extractAuthor(qTarget, null);
      const qTextEl = extractMainTextElement(qTarget, null);
      const qText = extractTextWithEmoji(qTextEl);
      const qImages = extractImages(qTarget, null);
      if (qText || qImages.length > 0) {
        quoted = { author: qAuthor, text: qText, images: qImages };
      }
    }

    return {
      id: extractTweetId(article, quoteContainer, text),
      author,
      text,
      cardText,
      images,
      quoted
    };
  }

  function getTopLevelTweetArticles() {
    return Array.from(document.querySelectorAll('article')).filter(
      (a) => !a.parentElement?.closest('article')
    );
  }

  function extractParentTweets(article) {
    const isStatusPage = /\/status\/\d+/.test(location.pathname);
    const allArticles = getTopLevelTweetArticles();
    const idx = allArticles.indexOf(article);
    if (idx <= 0) return [];

    const parents = [];

    if (isStatusPage) {
      // On a tweet detail page, tweets above the clicked reply are usually the parent thread / focal tweet.
      // Take up to 2 most relevant preceding tweets (always include the focal tweet or immediate parent).
      const start = Math.max(0, idx - 2);
      for (let i = start; i < idx; i++) {
        const p = extractSingleTweet(allArticles[i]);
        if (p.text || p.images.length > 0) {
          parents.push(p);
        }
      }
    } else {
      // On timeline, check if the immediately preceding tweet is visually connected by a thread line
      const prevArticle = allArticles[idx - 1];
      const prevCell = prevArticle.closest('[data-testid="cellInnerDiv"]') || prevArticle.parentElement;
      const currCell = article.closest('[data-testid="cellInnerDiv"]') || article.parentElement;
      if (prevCell && currCell && prevCell.nextElementSibling === currCell) {
        const hasReplyIndicator = (article.innerText || '').includes('Replying to') ||
          (article.innerText || '').includes('回复');
        if (hasReplyIndicator) {
          const p = extractSingleTweet(prevArticle);
          if (p.text || p.images.length > 0) {
            parents.push(p);
          }
        }
      }
    }

    return parents;
  }

  function extractTweetContext(article, includeContext = true) {
    const main = extractSingleTweet(article);
    const parents = includeContext ? extractParentTweets(article) : [];
    const quoted = includeContext ? main.quoted : null;

    const allImages = [
      ...main.images,
      ...(quoted ? quoted.images : []),
      ...parents.flatMap((p) => p.images)
    ];
    const uniqueImages = Array.from(new Set(allImages)).slice(0, 4);

    return {
      id: main.id,
      main: {
        author: main.author,
        text: main.text,
        cardText: main.cardText,
        images: main.images
      },
      quoted,
      parents,
      allImages: uniqueImages
    };
  }

  function buildInitialPrompt(ctx) {
    const sections = [];

    if (ctx.parents && ctx.parents.length > 0) {
      const parentStr = ctx.parents
        .map((p, i) => `【父帖 ${i + 1}】${p.author ? p.author + '：' : ''}\n${p.text || '（无文字，见配图）'}`)
        .join('\n\n');
      sections.push(`## 上下文（原帖 / 父帖）\n${parentStr}`);
    }

    let mainSection = `## 需要解析的目标帖子\n`;
    if (ctx.main.author) mainSection += `作者：${ctx.main.author}\n`;
    mainSection += ctx.main.text ? `内容：\n${ctx.main.text}` : `内容：（无文字，请结合配图解析）`;
    if (ctx.main.cardText) {
      mainSection += `\n附带链接卡片：${ctx.main.cardText}`;
    }
    sections.push(mainSection);

    if (ctx.quoted) {
      let qSection = `## 该帖子引用的推文（Quote Tweet）\n`;
      if (ctx.quoted.author) qSection += `原作者：${ctx.quoted.author}\n`;
      qSection += ctx.quoted.text ? `内容：\n${ctx.quoted.text}` : `内容：（无文字，见配图）`;
      sections.push(qSection);
    }

    sections.push('请帮我解析上面「需要解析的目标帖子」的意思、俚语、网络梗和语境。');
    return sections.join('\n\n');
  }

  window.XExplainerExtractor = {
    extractTweetContext,
    buildInitialPrompt
  };
})();
