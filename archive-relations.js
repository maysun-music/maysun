function numberChapters(chapters) {
  return chapters.map((chapter, index) => ({
    ...chapter,
    title: `${String(index + 1).padStart(2, '0')}. ${chapter.title.replace(/^\d+\.\s*/, '')}`
  }));
}

// Shared archive vocabulary, archive item assembly, and relationship scoring.
    // Shared archive vocabulary is loaded once from data/archive_tags.json.
    let archiveTagSet = new Set();
    let archiveTagAliases = new Map();

    function normalize(text) {
      return String(text ?? '').normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ').trim();
    }

    function configureArchiveTags(config) {
      archiveTagSet = new Set((config.tags || []).map(t => normalize(t).replace(/ /g, '-')));
      archiveTagAliases = new Map(Object.entries(config.aliases || {}).map(([key, value]) =>
        [normalize(key), normalize(value).replace(/ /g, '-')]));
    }

    function canonicalTag(value) {
      const key = normalize(value);
      const tag = archiveTagAliases.get(key) || key.replace(/ /g, '-');
      return archiveTagSet.has(tag) ? tag : '';
    }

    function archiveTags(item) {
      return [...new Set((Array.isArray(item.tags) ? item.tags : []).map(canonicalTag).filter(Boolean))];
    }

    function textFields(value) {
      if (Array.isArray(value)) return value.map(textFields).join(' ');
      if (value && typeof value === 'object') return Object.values(value).map(textFields).join(' ');
      return String(value ?? '');
    }

    function archiveProse(item) {
      return [
        item.title, item.description, item.short_description, item.description_after,
        item.back_story, item.technical, item.in_use, item.future,
        item.field_notes, item.components, item.components_tx, item.components_rx,
        item.effects, item.signal_flow, item.tools, item.venue, item.collaborators,
        showInstagramPosts(item).map(post => post.caption)
      ].map(textFields).join(' ').replace(/<[^>]*>/g, ' ');
    }

    function matches(item, q) {
      const query = normalize(q);
      if (!query) return true;
      const tag = canonicalTag(q);
      const tags = archiveTags(item);
      if (tag && tags.includes(tag)) return true;
      if (query === 'diy' && item.section === 'fabrication') return true;
      const haystack = normalize([
        archiveProse(item), item.type, item.section, item.year, item.date,
        item.location, item.city, item.id, item.txt, tags
      ].map(textFields).join(' '));
      return haystack.includes(query) || (!!tag && haystack.includes(normalize(tag)));
    }


    const STOP_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'by', 'from', 'as', 'is', 'was', 'are', 'were', 'be', 'been', 'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should', 'i', 'my', 'me', 'we', 'our', 'you', 'your', 'it', 'its', 'this', 'that', 'these', 'those', 'he', 'she', 'they', 'them', 'his', 'her', 'their', 'which', 'who', 'what', 'when', 'where', 'how', 'all', 'any', 'each', 'every', 'more', 'most', 'also', 'just', 'not', 'no', 'so', 'if', 'then', 'than', 'into', 'out', 'up', 'about', 'after', 'before', 'there', 'here', 'while', 'very', 'too', 'only', 'same', 'own', 'both', 'other', 'such', 'one', 'two', 'new', 'back', 'still', 'well', 'even', 'never', 'always', 'made', 'make', 'use', 'used', 'using', 'way', 'work', 'time', 'year', 'day', 'like', 'know', 'think', 'feel', 'want', 'need', 'start', 'find', 'found', 'take', 'get', 'got', 'put', 'set', 'come', 'go', 'give', 'see', 'let', 'around', 'between', 'without', 'within', 'along', 'down', 'left', 'right', 'next', 'last', 'long', 'small', 'large', 'full', 'short', 'old', 'good', 'since', 'later', 'early', 'often', 'much', 'many', 'some', 'few', 'less', 'once']);

    const RELATION_STOP_WORDS = new Set([
      ...STOP_WORDS, 'maysun', 'etienne', 'mason', 'nyc', 'york', 'brooklyn', 'montreal',
      'usa', 'canada', 'sound', 'sounds', 'audio', 'music', 'room', 'rooms',
      'space', 'spaces', 'system', 'systems', 'setup', 'project', 'projects',
      'video', 'videos', 'live', 'performance', 'work', 'recorded', 'recording',
      'using', 'built', 'based', 'custom', 'different', 'device', 'devices',
      'process', 'processes', 'development', 'documenting', 'documentation', 'creative', 'practice', 'art', 'artist', 'artists', 'research'
    ]);

    function relationTokens(text) {
      return normalize(String(text ?? '').replace(/https?:\/\/\S+/g, ' ')).split(/\s+/)
        .map(word => ({ cymbals: 'cymbal', microcontrollers: 'microcontroller',
          controllers: 'controller', speakers: 'speaker', installations: 'installation',
          improvisations: 'improvisation', improvs: 'improvisation', improv: 'improvisation' })[word] || word)
        .filter(word => word.length >= 3 && /[a-z]/.test(word) && !RELATION_STOP_WORDS.has(word));
    }

    function cleanTitle(item) {
      return normalize(String(item.title || '').replace(/^\d+\.\s*/, '').replace(/\[.*?\]/g, ''));
    }

    function instrumentFamily(item) {
      const title = cleanTitle(item);
      const family = title.match(/^(.+?)\s+v(?:ersion\s*)?\d+$/)?.[1];
      return family && /[a-z]{3}/.test(family) ? family : '';
    }

    function mediaKeys(item) {
      const ids = new Set((Array.isArray(item.media?.youtube) ? item.media.youtube : []).filter(id => /^[\w-]{11}$/.test(id)).map(id => 'youtube:' + id));
      const strings = [item.url, item.youtube_url, item.media?.bandcamp_embed].filter(Boolean);
      strings.forEach(value => {
        const text = String(value);
        for (const match of text.matchAll(/(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})(?=$|[?&#"'\s<])/g)) ids.add('youtube:' + match[1]);
        for (const match of text.matchAll(/https?:\/\/([\w.-]+\.bandcamp\.com\/(?:album|track)\/[\w-]+)/g)) ids.add('bandcamp:' + match[1].toLowerCase());
      });
      return ids;
    }

    function venueName(item) {
      if (item.venue) return normalize(item.venue);
      if (item.type === 'spatial template') {
        return cleanTitle(item).replace(/\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*\d{4}$/, '').trim();
      }
      return '';
    }

    function containsOrderedPhrase(needle, haystack) {
      if (needle.length < 2 || needle.length > 6) return false;
      for (let start = 0; start < haystack.length; start++) {
        if (haystack[start] !== needle[0]) continue;
        let cursor = start;
        let found = 1;
        while (found < needle.length) {
          const next = haystack.indexOf(needle[found], cursor + 1);
          if (next < 0 || next - cursor > 3) break;
          cursor = next;
          found++;
        }
        if (found === needle.length) return true;
      }
      return false;
    }

    function buildSimilarityMap(allItems, similarityMap) {
      similarityMap.clear();
      // The first dated CYCL V1 development note marks the start of its era.
      // This is a contextual relationship, not a claim about the gear at each show.
      const cyclStart = (allItems.find(item => item.id === 'cycl')?.field_notes || [])
        .map(note => note.date)
        .filter(date => /^\d{4}-\d{2}-\d{2}$/.test(date || ''))
        .sort()[0];
      const freq = new Map();
      const facts = allItems.map(item => {
        const tokens = relationTokens(archiveProse(item));
        const words = new Set(tokens);
        words.forEach(word => freq.set(word, (freq.get(word) || 0) + 1));
        const broadWords = new Set(normalize(archiveProse(item).replace(/https?:\/\/\S+/g, ' '))
          .split(/\s+/).filter(w => w.length >= 3 && /[a-z]/.test(w) && !STOP_WORDS.has(w) &&
            !['maysun','etienne','mason','nyc','york','brooklyn','montreal','usa','canada'].includes(w)));
        return { item, tokens, words, broadWords, title: cleanTitle(item),
          titleWords: relationTokens(cleanTitle(item)),
          family: instrumentFamily(item), venue: venueName(item),
          media: mediaKeys(item), tags: new Set(archiveTags(item)),
          explicit: new Set((Array.isArray(item.relations) ? item.relations : []).filter(Boolean)),
          showDay: item.section === 'shows' ? Date.parse(item.date) : NaN,
          cyclEra: item.section === 'shows' && !!cyclStart && item.date >= cyclStart };
      });
      const n = Math.max(facts.length, 1);
      const weight = word => Math.log(1 + n / (1 + freq.get(word)));
      // Derive project-name anchors from actual item titles, not a manual relation list.
      const anchors = facts.filter(f => ['fabrication', 'albums', 'resources'].includes(f.item.section))
        .filter(f => f.titleWords.length >= 2 && f.titleWords.length <= 6 &&
          f.titleWords.every(w => (freq.get(w) || 0) / n <= .3))
        .map(f => ({ id: f.item.id, words: f.titleWords }));
      facts.forEach(f => {
        f.anchors = new Set(anchors.filter(a => a.id === f.item.id ||
          containsOrderedPhrase(a.words, f.tokens)).map(a => a.id));
      });
      // Infer thematic concepts from the same controlled vocabulary and
      // exact phrase aliases in written material; never save inferred tags.
      const conceptTerms = new Map([...archiveTagSet].map(tag => [normalize(tag), tag]));
      archiveTagAliases.forEach((tag, alias) => {
        if (archiveTagSet.has(tag)) conceptTerms.set(alias, tag);
      });
      facts.forEach(f => {
        const prose = ' ' + normalize(archiveProse(f.item)) + ' ';
        f.concepts = new Set(f.tags);
        const title = ' ' + normalize(f.item.title) + ' ';
        f.titleConcepts = new Set();
        conceptTerms.forEach((tag, phrase) => {
          if (phrase && prose.includes(' ' + phrase + ' ')) f.concepts.add(tag);
          if (phrase && title.includes(' ' + phrase + ' ')) f.titleConcepts.add(tag);
        });
      });
      const conceptFreq = new Map();
      facts.forEach(f => f.concepts.forEach(t => conceptFreq.set(t, (conceptFreq.get(t) || 0) + 1)));
      const tagFreq = new Map();
      facts.forEach(f => f.tags.forEach(t => tagFreq.set(t, (tagFreq.get(t) || 0) + 1)));
      facts.forEach(f => {
        f.words = new Set([...f.words].filter(w => freq.get(w) / n <= .38));
        f.norm = Math.sqrt([...f.words].reduce((sum, w) => sum + weight(w) ** 2, 0));
        similarityMap.set(f.item.id, new Map());
      });
      for (let i = 0; i < facts.length; i++) {
        const a = facts[i];
        for (let j = i + 1; j < facts.length; j++) {
          const b = facts[j];
          const shared = [...a.words].filter(w => b.words.has(w));
          const textScore = a.norm && b.norm
            ? shared.reduce((sum, w) => sum + weight(w) ** 2, 0) / (a.norm * b.norm) : 0;
          const sharedTags = [...a.tags].filter(t => b.tags.has(t));
          const tagBoost = Math.min(.4, sharedTags.reduce((sum, t) =>
            sum + .09 + .04 * Math.log(1 + n / (1 + tagFreq.get(t))), 0));
          const sharedConcepts = [...a.concepts].filter(t => b.concepts.has(t));
          const rareConcept = sharedConcepts.some(t =>
            (a.tags.has(t) || b.tags.has(t)) && (conceptFreq.get(t) || n) / n <= .10);
          const titleConcept = sharedConcepts.some(t =>
            (a.titleConcepts.has(t) && b.tags.has(t)) || (b.titleConcepts.has(t) && a.tags.has(t)));
          const conceptBoost = Math.min(.3, sharedConcepts.length * .065) + (titleConcept ? .20 : 0) + (rareConcept ? .12 : 0);
          const plainScore = shared.length / Math.sqrt(Math.max(1, a.words.size * b.words.size));
          const broadShared = [...a.broadWords].filter(w => b.broadWords.has(w));
          const broadScore = broadShared.length /
            Math.sqrt(Math.max(1, a.broadWords.size * b.broadWords.size));
          const broadMatch = broadShared.length >= 2 && broadScore >= .075;
          const exactMedia = [...a.media].some(key => b.media.has(key));
          const exactVenue = !!a.venue && a.venue === b.venue;
          const sameFamily = !!a.family && a.family === b.family;
          const explicit = a.explicit.has(b.item.id) || b.explicit.has(a.item.id);
          const exactTitle = a.titleWords.length >= 2 && a.title === b.title;
          const distinctive = words => words.length >= 2 && words.every(w => (freq.get(w) || 0) / n <= .3);
          const titleMention = (distinctive(a.titleWords) && containsOrderedPhrase(a.titleWords, b.tokens)) ||
            (distinctive(b.titleWords) && containsOrderedPhrase(b.titleWords, a.tokens));
          const sharedProject = [...a.anchors].some(anchor => b.anchors.has(anchor));
          // A distinctive shared component/model identifier can establish a
          // technical connection, but not by itself and never via a place name.
          const sharedModel = shared.some(w => w.length >= 4 && /[a-z]\d|\d[a-z]/.test(w) &&
            (freq.get(w) || 0) <= 8);
          const technicalMatch = sharedModel && (sharedTags.length >= 1 ||
            (shared.length >= 3 && textScore >= .08));
          const solidText = shared.length >= 3 && (textScore >= .10 || plainScore >= .12);
          const taggedText = sharedTags.length >= 2 || (sharedTags.length >= 1 && shared.length >= 2 && plainScore >= .07);
          const thematicText = titleConcept || rareConcept ||
            (sharedConcepts.length >= 2 && shared.length >= 3 && plainScore >= .065) ||
            (sharedConcepts.length >= 1 && shared.length >= 4 && plainScore >= .09);
          const showPair = Number.isFinite(a.showDay) && Number.isFinite(b.showDay);
          const cyclEraLink = (a.item.id === 'cycl' && b.cyclEra) || (b.item.id === 'cycl' && a.cyclEra);
          // Prefer nearby performances, with an additional boost within the same era.
          const showBoost = showPair ? .35 + 1.15 / (1 + Math.abs(a.showDay - b.showDay) / 86400000 / 120) + (a.cyclEra === b.cyclEra ? .20 : 0) : 0;
          if (!(exactMedia || exactVenue || sameFamily || explicit || exactTitle || titleMention || sharedProject || technicalMatch || solidText || taggedText || thematicText || broadMatch || showPair || cyclEraLink)) continue;
          const score = (exactMedia ? 12 : 0) + (exactVenue ? 5 : 0) +
            (sameFamily ? 2.5 : 0) + (exactTitle ? 2 : 0) +
            (titleMention ? 1.5 : 0) + (sharedProject ? 1.8 : 0) + (technicalMatch ? .55 : 0) + (explicit ? .8 : 0) + Math.max(textScore, plainScore, broadScore * .9) + tagBoost + conceptBoost + showBoost + (cyclEraLink ? 2.4 : 0);
          similarityMap.get(a.item.id).set(b.item.id, score);
          similarityMap.get(b.item.id).set(a.item.id, score);
        }
      }
    }



    function showInstagramPosts(show) {
      return Array.isArray(show.instagram_posts)
        ? show.instagram_posts.filter(post => post && typeof post.caption === 'string' && post.caption.trim())
        : [];
    }

    function showYoutubeId(show) {
      return show.youtube_url?.match(
        /(?:[?&]v=|youtu\.be\/|\/shorts\/|\/embed\/)([\w-]{11})(?=$|[?&#/])/
      )?.[1] || '';
    }

    function showArchiveId(show) {
      const youtubeId = showYoutubeId(show);
      if (show.id) return show.id;
      if (youtubeId) return 'show-' + youtubeId;
      const slug = [show.venue, show.city, show.collaborators].map(normalize)
        .filter(Boolean).join(' ').replace(/ /g, '-');
      return 'show-' + show.date + '-' + slug;
    }

    function assembleArchiveItems(diy, albums, spatial, forever, installations, process, shows) {
      const showItems = shows.flatMap(show => {
        const youtubeId = showYoutubeId(show);
        const instagramPosts = showInstagramPosts(show);

        if (show.type !== 'past' || (!youtubeId && !instagramPosts.length) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(show.date)) return [];

        const [year, month] = show.date.split('-').map(Number);

        return [{
          id: showArchiveId(show),
          title: [show.venue, show.collaborators].filter(Boolean).join(' · '),
          type: 'live performance',
          section: 'shows',
          year,
          month,
          description: show.city || '',
          date: show.date,
          venue: show.venue || '',
          collaborators: show.collaborators || '',
          city: show.city || '',
          media: { youtube: youtubeId ? [youtubeId] : [] },
          instagram_posts: instagramPosts,
          youtube_url: youtubeId ? show.youtube_url : '',
          url: youtubeId ? show.youtube_url : ''
        }];
      });

      return [...diy, ...albums, ...spatial, ...forever, ...installations, ...process, ...showItems]
        .sort((a, b) => {
          const yearDiff = Number(b.year) - Number(a.year);
          if (yearDiff !== 0) return yearDiff;
          return Number(b.month || 0) - Number(a.month || 0);
        });
    }
