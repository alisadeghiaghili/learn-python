import type { LevelGroup } from './types';

export const deG2: LevelGroup = {
  seriesTitles: {
    names: 'Namen & Bindungen',
    containers: 'Container im Speicher',
    mutation: 'Mutation & Methoden',
    aliasing: 'Aliasing & Kopieren',
  },
  deepLessons: {},
  levels: {
    'first-name': {
      name: 'Der erste Name',
      brief: 'Bindet den Namen `x` an die Ganzzahl 3. Namen leben im Stack-Frame; kleine Ganzzahlen leben als Werte, nicht als Heap-Boxen.',
      learning: [
        'Ein Name lebt im Stack-Frame, nicht im Heap',
        'Kleine ints sind Werte, direkt im Frame abgelegt',
      ],
      fieldNotes: [
        'Namensbindung ist O(1) — ein einziger Tabellenzugriff',
        'Python-Namen sind Groß-/Kleinschreibung-empfindlich: `X` und `x` sind unterschiedlich',
      ],
      lesson: `Ein *Name* ist ein Etikett, das auf einen Wert zeigt. \`x = 3\` schreibt den Namen \`x\` in den aktuellen Stack-Frame und lässt ihn auf die Ganzzahl 3 zeigen.

Kleine Ganzzahlen wie 3 werden **direkt im Frame** abgelegt — im Heap siehst du dafür keine Box. Der Name ist kein kleines Kästchen, das die Zahl enthält, sondern ein Etikett auf der Zahl selbst.`,
    },
    rebind: {
      name: 'Neu binden',
      brief: 'Bindet `x` an 1 und bindet `x` dann neu an 2. Der Name zeigt einfach irgendwoanders hin — es gibt kein „Feld“, das bearbeitet würde.',
      learning: [
        'Neubinden verschiebt den Namen; es editiert kein Feld',
        'Der alte Wert ist weg, es sei denn, ein anderer Name zeigt noch auf ihn',
      ],
      fieldNotes: [
        'Nützlich für Zähler und Akkumulatoren: `n = 0` und dann `n = n + 1`',
        'Neu binden innerhalb einer Funktion ist lokal auf diese Funktion beschränkt (siehe S5)',
      ],
      lesson: `Einem schon benutzten Namen zuzuweisen *aktualisiert* nichts — es **bindet** den Namen neu an einen neuen Wert. Nach \`x = 2\` zeigt der Name \`x\` nicht mehr auf 1.

Deshalb ist „Variablen“ ein etwas irreführendes Wort: Es ist der Name, der sich ändert, nicht eine feste Stelle.`,
    },
    'a-real-object': {
      name: 'Ein echtes Objekt',
      brief: 'Bindet `xs` an die Liste `[1, 2, 3]`. Listen sind Heap-Objekte — der Name `xs` hält eine *Referenz*, nicht die Liste selbst.',
      learning: [
        'Veränderbare Container sind Heap-Objekte',
        'Ein Name hält eine Referenz (einen Pfeil), nicht das Objekt',
      ],
      fieldNotes: [
        'Heap-Objekte haben eine Identität — `id()` macht sie sichtbar',
        'Zwei Namen können auf dasselbe Objekt zeigen (nächste Serie)',
      ],
      lesson: `Jetzt baust du etwas Veränderbares. \`xs = [1, 2, 3]\` alloziert ein **List-Objekt im Heap** und macht den Namen \`xs\` zu einer Referenz darauf.

Schau auf das Canvas: Der Frame zeigt \`xs\` mit einem kleinen Pfeil auf eine teal Box im Heap. Die Box enthält die Liste; der Name zeigt nur auf sie. Diese Trennung ist der Kern des Speichermodells.`,
    },
    'values-vs-refs': {
      name: 'Werte vs. Referenzen',
      brief: 'Halte in einem Frame beide gleichzeitig: `x` ist die int 3, `xs` ist eine Liste. Sieh den Kontrast auf dem Canvas.',
      learning: [
        'Werte werden im Frame abgelegt; Referenzen zeigen auf den Heap',
        'Einen Wert zu kopieren und eine Referenz zu kopieren sind verschiedene Operationen',
      ],
      fieldNotes: [
        'NumPy/`dataclasses` stützen sich auf diese Wert-vs.-Referenz-Trennung',
        'Strings in CPython sind unveränderliche, wertähnliche Objekte',
      ],
      lesson: `Leg beide Arten von Bindung in einen Frame. \`x = 3\` ist ein **Wert** (keine Heap-Box); \`xs = [1, 2]\` ist eine **Referenz** (Pfeil auf eine Heap-Liste).

Der Visualizer hält diesen Unterschied sichtbar: \`x\` steht allein im Frame, während \`xs\` eine amber Kante zu einer Box mit sich führt. Kopierst du einen Wert, kopierst du die Zahl; kopierst du eine Referenz, kopierst du den Pfeil.`,
    },
    'shared-value': {
      name: 'Zwei Namen, ein Wert',
      brief: 'Bindet `a = 3` und dann `b = a`. Anders als bei einer Liste bekommt `b` seine eigene Kopie des Werts 3 — es gibt keine geteilte Box.',
      learning: [
        'Einen Wert zuzuweisen kopiert den Wert',
        'Eine Referenz zuzuweisen kopiert den Pfeil',
      ],
      fieldNotes: [
        'Deshalb kannst du einen int bedenkenlos „neu binden“ ohne Seiteneffekte',
        'Unveränderliche Werte machen Defaults in Funktions-Signaturen sicher',
      ],
      lesson: `Bei einem kleinen int kopiert \`b = a\` den **Wert**, keine Referenz. Beide Namen zeigen auf die Zahl 3, aber es gibt kein Heap-Objekt, das sie verbindet.

Vergleiche das mit einer Liste (nächste Serie): Bei einer Liste teilt \`b = a\` ein einzelnes Objekt. Ob eine Zuweisung teilt oder kopiert, hängt allein davon ab, ob der Wert ein Heap-Objekt ist.`,
    },
    'delete-a-name': {
      name: 'Einen Namen löschen',
      brief: 'Zwei Namen teilen eine Liste. `del`e einen — die Liste lebt noch (der andere Name hält sie). `del`e den letzten — die Liste verlässt den Heap.',
      learning: [
        'del entfernt einen Namen, nicht das Objekt',
        'Ein Objekt lebt, bis seine letzte Referenz weg ist',
      ],
      fieldNotes: [
        '`del` ist, wie ein Scope seine Locals beim Verlassen frei gibt',
        'Zählung der Referenzen (RAM-Tab) entscheidet über „letzte Referenz“',
      ],
      lesson: `Ein Name ist nur ein Pfeil. \`del a\` entfernt *diesen Pfeil* — nicht das Objekt. Hier teilen \`a\` und \`b\` eine Liste, also lebt die Liste nach \`del a\` weiter, weil \`b\` noch auf sie zeigt.

Nur wenn **jeder** Name auf einem Objekt gelöscht wird, wird es unerreichbar und verlässt den Heap (das Canvas lässt es fallen). Das ist die Objekt-Lebenszeit: ein Objekt lebt, solange etwas auf es referenziert.

Beobachte das Canvas: nach \`del a\` bleibt die List-Box (eine Kante); nach \`del b\` verschwindet sie (null Kanten).`,
    },
    'list-update-in-place': {
      name: 'List in-place aktualisieren',
      brief: 'Bindet `xs` an `[1, 2]` und setzt Index 0 auf 9, damit die Liste `[9, 2]` wird — dasselbe Objekt, neuer Inhalt.',
      learning: [
        'Index-Zuweisung mutiert den Container in-place',
        'Die Objektidentität bleibt bei In-place-Änderungen erhalten',
      ],
      fieldNotes: [
        'In-place-Operationen machen `for`-Loops über Listen effizient',
        'Vorsicht beim Mutieren einer Liste, über die gerade iteriert wird',
      ],
      lesson: `\`xs[0] = 9\` editiert die Liste **in-place** — dasselbe Heap-Objekt enthält jetzt ein anderes erstes Element. Kein neues Objekt, keine Neubindung; die amber Kanten bleiben unverändert, der Inhalt der Box hat sich geändert.

Index-Zuweisung mutiert den benannten Container — genau das, was man für In-place-Updates erwartet.`,
    },
    'dict-entry': {
      name: 'Dict-Eintrag',
      brief: 'Erstelle `d = {"lang": "Python"}` und füge dann den Key `"level"` mit dem Wert `1` hinzu. Keys und Werte leben beide im Heap-Objekt.',
      learning: [
        'Ein dict ist ein einzelnes Heap-Objekt aus Key/Wert-Paaren',
        'Einen neuen Key zu setzen mutiert das dict in-place',
      ],
      fieldNotes: [
        '`dict`-Zugriff ist amortisiert O(1) über eine Hash-Tabelle',
        'Keys müssen hashbar sein — unhashbare Listen können keine Keys sein',
      ],
      lesson: `Ein Dictionary ist ein einzelnes Heap-Objekt, das **Key → Wert-Paare** enthält. \`d["level"] = 1\` fügt ein neues Paar in die bestehende Box ein, statt \`d\` neu zu binden.

Keys sind Teil des Objekts; einen komplett neuen Key zu setzen vergrößert das Objekt in-place. Der Name \`d\` zeigt auf dieselbe Box wie vorher.`,
    },
    'tuple-identity': {
      name: 'Tuple-Identität',
      brief: 'Erstelle das Tuple `t = (1, 2)` und binde `u = t`. Es müssen dasselbe Objekt sein — Tuples sind unveränderlich und identitätsstabil.',
      learning: [
        'Tuples sind unveränderlich, daher ist Aliasing sicher',
        'Unveränderliche Objekte können als dict-Keys verwendet werden',
      ],
      fieldNotes: [
        'Nutze Tuples für feste Datensätze (z. B. ein Koordinatenpaar)',
        'Named Tuples fügen einfachen Tuples lesbare Feldnamen hinzu',
      ],
      lesson: `Tuples sind unveränderlich, daher ist es immer sicher, sie zu aliasen: Es gibt keine In-place-Änderung, die versehentlich geteilt werden könnte. \`u = t\` bindet \`u\` an dasselbe Tuple-Objekt.

Da Tuples sich nicht ändern können, kannst du sie frei herumreichen und sogar als Dictionary-Keys verwenden — etwas, das veränderbare Lists nicht können.`,
    },
    'set-semantics': {
      name: 'Set-Semantik',
      brief: 'Baue das Set `s = {1, 2, 2, 3}`. Sets speichern nur eindeutige Werte, daher verschwindet das doppelte 2.',
      learning: [
        'Sets halten nur eindeutige Werte',
        'Ein Set ist wie eine List oder ein dict ein Heap-Objekt',
      ],
      fieldNotes: [
        '`set(a) | set(b)` vereinigt zwei Sammlungen',
        'Leere Sets müssen als `set()` geschrieben werden, nicht `{}` (das ist ein leeres dict)',
      ],
      lesson: `Ein Set-Literal sieht wie ein dict aus, hat aber keine \`:\. \`s = {1, 2, 2, 3}\` alloziert ein **Set**-Heap-Objekt, das nur die *eindeutigen* Werte enthält: das wiederholte \`2\` wird zu einem einzigen.

Sets eignen sich hervorragend für „Mitgliedschafts“-Fragen — \`x in s\` — und zum Deduplizieren einer Liste mit \`set(my_list)\`.`,
    },
    'the-grid': {
      name: 'Die Grid-Falle',
      brief: '`[[0] * 3] * 3` sieht aus wie ein 3×3-Grid, ist aber **eine innere Liste, dreifach wiederholt**. Ändere eine Zelle, und die ganze Spalte ändert sich. Baue ein Grid, in dem jede Reihe ihre eigene Liste ist.',
      learning: [
        '`[[0]*3]*3` wiederholt eine Listenreferenz, nicht drei Listen',
        'Baue ein Grid mit einer frischen inneren Liste pro Reihe',
      ],
      fieldNotes: [
        'Dieselbe Falle bei `defaultdict` oder jedem veränderlichen Standardwert',
        'List-Comprehensions (`[[0]*3 for _ in range(3)]`) vermeiden es in echtem Python',
      ],
      lesson: `Der verlockende Einzeiler \`g = [[0] * 3] * 3\` baut **nicht** neun unabhängige Zellen. \`[0] * 3\` macht eine innere Liste \`[0, 0, 0]\`, und \`[inner] * 3\` wiederholt *die gleiche Referenz* dreimal. Also sind \`g[0]\`, \`g[1]\` und \`g[2]\` alle **dasselbe** Listenobjekt.

Setze \`g[0][0] = 9\`, und du siehst 9 in der ersten Zelle **jeder** Reihe — denn es gibt nur eine innere Liste, dreimal aliasiert. Das Canvas zeigt drei Zeilen-Namen, die auf eine List-Box zulaufen.

Die Lösung: pro Reihe eine *frische* innere Liste bauen — eine Schleife, die dreimal eine neue \`[0, 0, 0]\` \`append\`ed. Jetzt ist jede Reihe ihr eigenes Objekt.`,
    },
    'grow-with-append': {
      name: 'Mit append vergrößern',
      brief: 'Bindet `a = [1]` und vergrößert sie mit `a.append(2)` zu `[1, 2]`. Das Objekt bleibt dasselbe, nur länger.',
      learning: [
        '`.append()` mutiert in-place und gibt None zurück',
        'In-place-Methoden erhalten die Objektidentität',
      ],
      fieldNotes: [
        'Nutze in einer Schleife lieber `append` als `a = a + [x]` (O(1) vs. O(n))',
        '`.extend()` hängt viele Elemente auf einmal an',
      ],
      lesson: `Methoden wie \`append\` mutieren das Objekt in-place und geben \`None\` zurück. Der Name \`a\` zeigt weiterhin auf dieselbe Liste — sie ist nur länger geworden.

Das unterscheidet sich von \`a = a + [2]\`, das eine *neue* Liste bauen und \`a\` neu binden würde. Append editiert; Konkatenation bindet neu.`,
    },
    'in-place-plus': {
      name: '+= ist in-place, + nicht',
      brief: 'Zwei Namen teilen eine Liste. `a += [2]` verlängert die *gleiche* Liste in-place (der Alias sieht es); `a = a + [2]` baut eine *neue* Liste und bindet `a` neu (der Alias sieht es nicht).',
      learning: [
        '`list += other` verlängert in-place (Aliasse sehen es)',
        '`list = list + other` baut eine neue Liste und bindet neu',
      ],
      fieldNotes: [
        'Dasselbe gilt für `+=` auf ints: ints sind unveränderlich, also ist es immer ein Neubinden',
        'Beobachte das Canvas: eine Box mit zwei Kanten vs. zwei Boxen',
      ],
      lesson: `Hier zeigen \`a\` und \`b\` auf **dieselbe** Liste. Zwei ähnliche, aber nicht gleiche Operationen:

- \`a += [2]\` ist \`list.__iadd__\` — es **verlängert die bestehende Liste in-place**. Da \`b\` dieselbe Liste teilt, wächst auch \`b\`: \`[1, 2]\`.
- \`a = a + [2]\` baut eine **völlig neue** Liste aus \`a + [2]\` und bindet \`a\` neu darauf. \`b\` zeigt weiter auf das alte \`[1]\`.

Das Ziel ist \`b == [1, 2]\`, das nur das in-place \`+=\` erreicht. Das ist derselbe Mutate-vs-Rebind-Schnitt, den du bei Funktionen kennengelernt hast, jetzt auf dem Operator.`,
    },
    'pop-returns': {
      name: 'Pop gibt zurück',
      brief: 'Bindet `a = [1, 2]`, dann `last = a.pop()`. `pop` entfernt das letzte Element *und* gibt es zurück — `last` sollte 2 sein.',
      learning: [
        '`.pop()` mutiert die Liste und gibt das entfernte Element zurück',
        'Der Rückgabewert kann an einen neuen Namen gebunden werden',
      ],
      fieldNotes: [
        '`pop` ist so, wie du einen Stack implementierst: `push = append`, `pop = pop`',
        'Pop vom Ende ist O(1); vom Anfang ist O(n)',
      ],
      lesson: `Anders als \`append\` hat \`pop\` einen **Rückgabewert**: das Element, das es entfernt hat. Nach \`last = a.pop()\` schrumpft die Liste auf \`[1]\` und \`last\` enthält das entfernte \`2\`.

„Mutieren und zurückgeben“ ist ein häufiges Muster — dieselbe Liste wird bearbeitet, während gleichzeitig ein nützlicher Wert entsteht.`,
    },
    'dict-get-safe': {
      name: 'Sicheres dict-get',
      brief: 'Mit `d = {"a": 1}` liest du einen fehlenden Key sicher aus: `v = d.get("b", 0)`. `get` gibt den Standardwert zurück, statt eine Ausnahme zu werfen.',
      learning: [
        '`.get(key, default)` gibt einen Standardwert zurück, statt eine Ausnahme zu werfen',
        'Optionale Keys auszulesen ist ein häufiges Muster aus der Praxis',
      ],
      fieldNotes: [
        '`dict.setdefault` setzt bei einem Miss den Standardwert — ein nützlicher Nebeneffekt',
        'Vermeide `try/except KeyError`, wenn `get` die Absicht besser ausdrückt',
      ],
      lesson: `\`d["b"]\` würde bei einem fehlenden Key \`KeyError\` werfen. \`d.get("b", 0)\` gibt dagegen den **Standardwert** \`0\` zurück, wenn der Key nicht existiert.

Das macht \`get\` zum idiomatischen Weg, optionale Einträge zu lesen, ohne jeden Zugriff in \`try\`/\`except\` einzwickeln.`,
    },
    'dict-update-merge': {
      name: 'Dict update / merge',
      brief: 'Mit `d = {"a": 1}` fügst du weitere Paare per `d.update({"b": 2})` hinzu, sodass `d` zu `{"a": 1, "b": 2}` wird.',
      learning: [
        '`.update()` merged ein anderes dict in-place hinein',
        'Bestehende Keys werden überschrieben; neue Keys werden hinzugefügt',
      ],
      fieldNotes: [
        '`defaults.update(user_config)` ist ein Standard-Config-Muster',
        'In echtem Python baut der `|`-Operator ein *neues* dict statt zu mutieren — dieser Sandbox parst `|` noch nicht',
      ],
      lesson: `\`update\` merged eine andere Mapping in \`d\` **in-place**: Übereinstimmende Keys werden überschrieben, neue Keys werden hinzugefügt. Der Name \`d\` zeigt weiterhin auf dasselbe dict.

Das ist die Grundlage von Konfigurations-Layering — mit Defaults starten und dann mit \`update\` User-Overrides darüberlegen.`,
    },
    'two-names-one-list': {
      name: 'Zwei Namen, eine List',
      brief: 'Erstelle `a = [1]` und `b = a`, sodass beide Namen auf dieselbe Liste zeigen. Füge dann über `a` die 2 an. `b` muss es sehen.',
      learning: [
        '`b = a` teilt das Objekt; es kopiert es nicht',
        'Änderungen über einen Alias sind über alle Aliasse sichtbar',
      ],
      fieldNotes: [
        'Deshalb sind Standard-`list`-Argumente eine Falle',
        'Erkenne Aliasing mit `a is b` (der Kurs lehrt bereits `is`)',
      ],
      lesson: `Das ist der klassische Python-Fallstrick. \`b = a\` kopiert die Liste **nicht** — es bindet \`b\` an dasselbe Objekt, auf das \`a\` zeigt. Zwei amber Kanten führen jetzt auf dieselbe teal Box.

Wenn du \`a.append(2)\` aufrufst, mutierst du das geteilte Objekt, daher sieht auch \`b\` \`[1, 2]\`. Aliasing ist die häufigste Ursache für überraschende Mutationen.`,
    },
    'copy-dont-alias': {
      name: 'Kopieren, nicht aliasen',
      brief: 'Erstelle `a = [1]`. Binde `b` mit `.copy()` an eine *neue* Liste mit demselben Inhalt. `a` und `b` müssen verschiedene Objekte sein.',
      learning: [
        '`.copy()` erstellt eine oberflächliche, unabhängige Kopie des Containers',
        'Eine oberflächliche Kopie kopiert die Referenzen auf verschachtelte Objekte, nicht die Objekte selbst',
      ],
      fieldNotes: [
        'Die Copy-Semantics-Serie zeigt, was eine oberflächliche Kopie teilt',
        'Greife zu `.copy()`, bevor du eine Liste mutierst, die dir nicht gehört',
      ],
      lesson: `Manchmal willst du denselben *Inhalt*, aber ein separates Objekt. \`b = a.copy()\` alloziert eine **neue** Liste mit denselben Elementen.

Jetzt zeigen \`a\` und \`b\` auf zwei verschiedene Heap-Boxen. Das Mutieren der einen betrifft die andere nicht mehr. \`.copy()\` ist eine oberflächliche Kopie — verschachtelte Objekte innerhalb werden weiterhin geteilt (eine Nuance, die du später zu spüren bekommst).`,
    },
    'rebind-vs-mutate': {
      name: 'Neu binden vs. mutieren',
      brief: 'Beginne mit `a = [1]` und `b = a`. Binde `a` neu an eine neue Liste `[9]`. `b` muss weiterhin die alte Liste `[1]` sein.',
      learning: [
        'Einen Namen neu zu binden betrifft andere Namen auf demselben Objekt nicht',
        'Mutieren betrifft alle Aliasse; Neubinden nicht',
      ],
      fieldNotes: [
        'Diese beiden zu verwechseln ist die Ursache vieler „Warum hat sich meine Liste geändert?“-Bugs',
        'Linter und Typperchecker stoppen dich nicht — das Speichermodell schon',
      ],
      lesson: `Es gibt zwei sehr unterschiedliche Dinge, die du tun kannst: Das Objekt **mutieren** oder den Namen **neu binden**.

Hier bindet \`a = [9]\` \`a\` an eine *neue* Liste neu. Das alte \`[1]\` bleibt unangetastet, und \`b\` — das immer noch darauf zeigt — zeigt weiter auf \`[1]\`. Die zwei Namen haben sich getrennt. Mutation editiert in-place; Neubinden verschiebt nur ein Etikett.`,
    },
    'identity-is': {
      name: 'Identität: `is`',
      brief: 'Bindet `a = [1]` und `b = a` und berechnet dann `ok = a is b`. `is` prüft, ob zwei Namen dasselbe Objekt sind.',
      learning: [
        '`is` vergleicht die Objektidentität, `==` den Wert',
        'Zwei aliasede Namen sind per `is` dasselbe Objekt',
      ],
      fieldNotes: [
        '`is None` ist idiomatisch, weil `None` ein Singleton ist',
        'Nutze `is` nie für Zahlen-Gleichheit — dafür ist `==`',
      ],
      lesson: `Der \`is\`-Operator stellt eine schärfere Frage als \`==\$: Sind das **dasselbe Objekt**, oder nur gleich? Da \`b = a\` ist, halten beide Namen dieselbe Heap-Id, daher ist \`a is b\` \`True\`.

Nutze \`==\`, um *Werte* zu vergleichen, und \`is\`, um *Identität* zu vergleichen. Bei Container-Objekten weichen die zwei wirklich voneinander ab: Zwei Lists können \`==\` sein, ohne \`is\` zu sein.`,
    },
    'equals-not-identity': {
      name: 'Gleich ist nicht dasselbe',
      brief: 'Mache zwei *getrennte* Lists, die gleich sind: `a = [1, 2]` und `b = [1, 2]`. Sie müssen `==` sein, aber nicht `is`.',
      learning: [
        '`==` vergleicht Werte, `is` vergleicht Identität',
        'Zwei gleiche Lists können verschiedene Objekte sein',
      ],
      fieldNotes: [
        'Bei Lists lieber `==`, wenn es um den Inhalt geht',
        'Nutze `is` für Identität und für den `is None`-Idiom',
      ],
      lesson: `Zwei List-Literale mit denselben Einträgen bauen **zwei verschiedene Objekte**. \`a == b\` fragt «halten sie dieselben Werte?» — ja, also \`True\`. \`a is b\` fragt «sind sie *dasselbe Objekt*?» — nein, also \`False\`.

Das ist das Paar, das Leute durcheinanderbringt: Gleichheit geht um *Inhalt*, Identität um *welche Box*. Zwei Lists können \`==\` sein, ohne \`is\` zu sein. Wenn du \`b = a\` schreibst, kopierst du den Pfeil (eine Box); wenn du \`b = [1, 2]\` schreibst, baust du eine zweite Box.`,
    },
  },
};
