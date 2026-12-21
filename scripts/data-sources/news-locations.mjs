// Feed text is Bulgarian. Match whole names, including the common district forms.
// JS \b is ASCII-based and cannot delimit Cyrillic place names.
const local = [
  ["Szmocsevo", /смочево|smochevo/],
  ["Pasztra", /пастра|pastra/],
  ["Padala", /Падала|ПАДАЛА|(?:с\.|село) падала|Padala|padala/],
  ["Kocserinovo", /кочериново|кочериновск\p{L}*|kocherinovo/],
  ["Sztob", /стоб|стобски(?:те)?\s+пирамиди|stob/],
  ["Porominovo", /пороминово|porominovo/],
];

const districts = {
  kyustendil: [
    ["Kjusztendil", /кюстендил(?:ско|ск\p{L}+)?|kyustendil|kiustendil/],
    ["Dupnica", /дупница|дупнишк\p{L}*|dupnitsa/],
    ["Bobov dol", /бобов дол|бобовдолск\p{L}*/],
    ["Bobosevo", /бобошево|бобошевск\p{L}*/],
    ["Nevesztino", /невестино/],
    ["Szapareva banya", /сапарева баня|сапаревобанск\p{L}*/],
    ["Trekljano", /трекляно/],
  ],
  blagoevgrad: [
    ["Blagoevgrad", /благоевград(?:ск\p{L}*)?|blagoevgrad|пиринско/],
    ["Banszko", /банско|банскалии|bansko/],
    ["Belica", /белица/],
    ["Goce Delcsev", /(?:в|от|до|за|край|град|гр\.|община) гоце делчев|гоцеделчевск\p{L}*/],
    ["Garmen", /гърмен|гърменск\p{L}*/],
    ["Kreszna", /кресна|кресненск\p{L}*/],
    ["Petrics", /петрич|петричк\p{L}*/],
    ["Razlog", /разлог|разложк\p{L}*/],
    ["Szandanszki", /сандански/],
    ["Szatovcsa", /сатовча/],
    ["Szimitli", /симитли/],
    ["Sztrumjani", /струмяни/],
    ["Hadzsidimovo", /хаджидимово/],
    ["Jakoruda", /якоруда/],
    ["Melnik", /мелник/],
  ],
};

function whole(pattern, flags = pattern.flags) {
  return new RegExp("(?<![\\p{L}\\p{N}])(?:" + pattern.source + ")(?![\\p{L}\\p{N}])", "u" + flags);
}
function patterns(rows) {
  return rows.map(([name, pattern]) => [name, whole(pattern, name === "Padala" ? "" : "i")]);
}
const localNames = patterns(local);
const districtNames = Object.entries(districts).map(([district, rows]) => [district, patterns(rows)]);
const town = whole(/(?:град(?:а|ът)?|гр\.|община(?:та)?|общ\.|кмет(?:ът|а)? на|жители(?:те)? на) [„"]?(?:рила|rila)|рила,? (?:обл\.?|област) кюстендил|рилска(?:та)? община/i);
const rila = whole(/рила|rila/i);
const municipal = whole(/общините|общински(?:ят)? съвет|кмет(?:ът|а)?|кочериново|пастра|смочево|стоб|пороминово/i);
const alpine = whole(/планина(?:та)?|хижа|връх|сняг|лавин\p{L}*|планинск\p{L}*|национален парк|пътеки|езера(?:та)?/i);
const mountain = whole(/рилски(?:я|ят|те)? (?:манастир|езера|планини|върхове|хижи)|рилската (?:планина|обител)|рилския край|мусала|мальовица|паничище|боровец/i);
const energyTopic = whole(/(?:енергети|електроенерги|електропренос|електроразпредел|фотоволта|въглищн|ветроенерг|електроцентрал|електрозахранван)\p{L}*|(?:зелена|слънчева|вятърна|възобновяема|ядрена) енергия|(?:соларн|вятърн)\p{L}* (?:парк|панел|централ)\p{L}*|ток(?:а|ът)?|енергиен пазар|енергийни(?:те)? (?:проекти|мощности)|солари|електричество|аец|тец|вец|веи|кевр/i);

function searchable(value) {
  return value.normalize("NFC").replace(/\s+/g, " ")
    .replace(/(?:ул\.|улица|бул\.|булевард|хотел|пфк|фк|соу|оу) [„"]?(?:рила|сандански|гоце делчев|благоевград|кюстендил)(?!\p{L})|яне сандански/giu, "\n");
}

export function newsLocation(title, summary = "", categories = []) {
  const tags = Array.isArray(categories) ? categories : [categories];
  if ([title, summary.slice(0, 180), ...tags].some((value) => energyTopic.test(value))) return null;

  // Keep the first supporting phrase per place, preferring the headline.
  // A phrase must occur within one field, never across two RSS categories.
  const fields = [
    ["title", searchable(title)],
    ["summary", searchable(summary)],
    ...tags.map((tag) => ["category", searchable(tag)]),
  ];
  function find(pattern) {
    for (const [field, text] of fields) {
      const term = pattern.exec(text)?.[0];
      if (term) return { field, term };
    }
    return null;
  }

  const areas = new Set();
  const placeMatches = [];
  // Context can disambiguate Rila, but is not itself a place-name match.
  const mentionsRila = find(rila);
  const city = find(town) || (mentionsRila && find(municipal) && !find(alpine) ? mentionsRila : null);
  if (city) placeMatches.push({ place: "Rila", ...city });
  for (const [name, pattern] of localNames) {
    const match = find(pattern);
    if (match) placeMatches.push({ place: name, ...match });
  }
  if (placeMatches.length) {
    areas.add("local");
    areas.add("kyustendil");
  }
  const peak = find(mountain) || (!city && mentionsRila);
  if (peak) {
    areas.add("mountain");
    placeMatches.push({ place: "Rila-hegység", ...peak });
  }
  for (const [district, names] of districtNames) {
    for (const [name, pattern] of names) {
      const match = find(pattern);
      if (!match) continue;
      placeMatches.push({ place: name, ...match });
      areas.add(district);
    }
  }
  return placeMatches.length ? { areas: [...areas], places: placeMatches.map(({ place }) => place), placeMatches } : null;
}
