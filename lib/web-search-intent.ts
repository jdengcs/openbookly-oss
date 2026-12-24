// A conservative, local spending gate, not an open-ended intent classifier.
// Only pass the current consumer question here; history and owner documents
// must not opt a later turn into a paid search. Unsupported/ambiguous phrasing
// stays model-only; consumers can explicitly say "search online" to opt in.
const REQUEST_PREFIX = /^(?:(?:please\s+)?(?:(?:can|could|would|will)\s+you\s+|(?:i\s+(?:want|need|would\s+like)|i'd\s+like)\s+you\s+to\s+|what\s+(?:can|could)\s+you\s+))?(?:please\s+)?/;
const WEB_TARGET = /\b(?:online|(?:on|across|via|using)\s+(?:the\s+)?(?:web|internet)|the\s+(?:web|internet)(?=\s+for\b|$)|(?:their|its|the|official|business(?:'s)?)\s+(?:official\s+)?(?:website|site)|https?:\/\/)/;
const SEARCH_ACTION = /^(?:search|browse)\s+(?:(?:on|through|across|using)\s+)?(?:the\s+)?(?:web|internet|online)\b|^(?:do|run|perform)\s+(?:an?\s+)?(?:web|internet|online)\s+search\b|^(?:use\s+)?(?:web|internet|online)\s+search\b/;
const CHECK_ACTION = /^(?:search|browse|find|check|verify|confirm|read|visit|open)\b|^look\s+(?:at|on|through|online)\b/;
const LOOKUP_ACTION = /^(?:look\s+(?:up\b(?!\s+(?:to|at)\b)|(?:it|this|that|them)\s+up\b)|lookup\b)/;
const GOOGLE_ACTION = /^google\s+(?:it|this|that|them|their|the|whether|if|for)\b/;
const LOCAL_CONTEXT = /\b(?:previous|earlier|last|prior|above|below|pasted|provided|supplied|attached|uploaded|shared|quoted)\s+(?:messages?|answers?|repl(?:y|ies)|responses?|conversation|information|details|text|documents?|notes?|context|content)\b|\b(?:i|we|you)(?:'ve|\s+have)?\s+(?:(?:already|just|previously)\s+)?(?:provided|pasted|supplied|shared|sent|attached|uploaded|wrote|mentioned)\b|\b(?:in|from|using|within)\s+(?:(?:this|our|the)\s+)?(?:chat|conversation|context)\b/;
const NEGATED_SEARCH = /\b(?:do\s+not|don't|dont|never|without|no\s+(?:need\s+(?:to|for)|more)|avoid|skip|stop|rather\s+than)\b[^.!?;\n]{0,60}\b(?:search(?:ing)?|brows(?:e|er|ing)|look(?:ing)?\s+(?:up|(?:it|this|that|them)\s+up)|lookup|googl(?:e|ing)|web|internet|online|website)\b|\b(?:no|not)\s+(?:web|internet|online)\s+search\b/;

export function requestsWebSearch(content: string): boolean {
  // Quoted examples and code are data, not permission to spend. Normalize
  // typographic apostrophes so "don't" and "don’t" share the same opt-out.
  const text = content.toLowerCase().replace(/[‘’]/g, "'")
    .replace(/```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|“[^”\n]*”/g, " ")
    .replace(/(^|[\s(:])'[^'\n]+'(?=$|[\s.,!?:;)])/g, "$1 ");
  // An explicit opt-out wins even if another clause mentions an online search.
  if (NEGATED_SEARCH.test(text)) return false;

  return text.split(/[.!?;\n]+/).some(part => {
    const clause = part.trim();
    const request = clause.replace(REQUEST_PREFIX, "");
    if (SEARCH_ACTION.test(request)) return true;
    // "Look up" can mean read existing conversation details. Only an explicit
    // web-search request overrides a reference to already supplied context.
    if (LOCAL_CONTEXT.test(request)) return false;
    if (LOOKUP_ACTION.test(request) || GOOGLE_ACTION.test(request)) return true;
    // A polite direct request makes "Google <business>" a verb; a bare
    // business name such as "Google Store" is not sufficient on its own.
    if (request !== clause && /^google\s+\S/.test(request)) return true;
    return CHECK_ACTION.test(request) && WEB_TARGET.test(request);
  });
}
