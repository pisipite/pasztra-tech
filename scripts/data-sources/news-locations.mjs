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

// The unqualified name "Рила" is ambiguous; use nearby town/municipal cues,
// and keep mountain and village tags together when both are mentioned.
export function newsLocation(title, summary = "", categories = "") {
  const text = [title, summary, categories].join(" ").normalize("NFC").replace(/\s+/g, " ")
    .replace(/(?:ул\.|улица|бул\.|булевард|хотел|пфк|фк|соу|оу) [„"]?(?:рила|сандански|гоце делчев|благоевград|кюстендил)(?!\p{L})|яне сандански/giu, "");
  if (energyTopic.test(title + " " + categories) || energyTopic.test(summary.slice(0, 180))) return null;

  const areas = new Set();
  const places = new Set();
  const mentionsRila = rila.test(text);
  const city = town.test(text) || (mentionsRila && municipal.test(text) && !alpine.test(text));
  if (city) places.add("Rila");
  for (const [name, pattern] of localNames) {
    if (pattern.test(text)) places.add(name);
  }
  if (places.size) {
    areas.add("local");
    areas.add("kyustendil");
  }
  if (mountain.test(text) || (mentionsRila && !city)) {
    areas.add("mountain");
    places.add("Rila-hegység");
  }
  for (const [district, names] of districtNames) {
    for (const [name, pattern] of names) {
      if (!pattern.test(text)) continue;
      places.add(name);
      areas.add(district);
    }
  }
  return places.size ? { areas: [...areas], places: [...places] } : null;
}
