/** German catalog. UI chrome here; teaching copy (levels, series titles, deep
 *  lessons) comes from the de-gN group files. Commands & CLI stay English.
 */

import type { Catalog } from './types';
import { deG1 } from './de-g1';
import { deG2 } from './de-g2';
import { deG3 } from './de-g3';
import { deG4 } from './de-g4';
import { deG5 } from './de-g5';

export const de: Catalog = {
  locale: 'de',
  dir: 'ltr',
  ui: {
    menuLabel: 'Menü',
    language: 'Sprache',
    levels: 'Level',
    lesson: 'Lektion',
    lessonTitle: "Lektion dieses Levels erneut abspielen",
    guide: 'Leitfaden',
    hint: 'Tipp',
    solution: 'Lösung',
    undo: 'Rückgängig',
    reset: 'Zurücksetzen',
    sandboxBtn: 'Sandbox',
    help: 'Hilfe',
    visitorsTitle: 'Eindeutige Besucher',
    githubTitle: 'GitHub-Repository',
    support: 'Unterstützen',
    supportTitle: 'Projekt unterstützen',
    supportMenu: 'Menü: Unterstützung',
    buymeacoffeeTitle: 'Buy Me a Coffee',
    coffeebedeTitle: 'Coffee Bede',
    titleLine: (idx, name) => `Level ${idx} · ${name}`,
    sandboxTitle: 'Sandbox',

    sandboxWelcome: 'learnpython-Sandbox. Tippe Python-Statements ein, oder `help`.',
    levelMeta: (name) => `Level: ${name}`,

    dockSandboxTitle: 'Sandbox',
    dockSandboxObjective:
      'Tippe Python, um den Speichergraphen zu verändern. Namen sitzen auf dem Stack; veränderbare Objekte liegen im Heap; bernsteinfarbene Kanten sind Referenzen.',
    dockStartHere: 'Hier starten',
    dockStartHereItems: [
      '`a = [1]` — ein Name, der auf eine Heap-Liste zeigt',
      '`b = a` — zwei Namen, ein Objekt (Aliasing)',
      '`a.append(2)` — das gemeinsame Objekt an Ort und Stelle verändern',
    ],
    dockNoActiveLevel: 'Kein aktives Level',
    dockNoActiveLevelDetail: 'Wähle ein Level aus dem Menü, um die Zielprüfung zu starten.',
    nextTitle: 'Nächste',
    allChecksPassed: 'Alle Prüfungen bestanden.',
    tryLabel: 'probier',
    nowChip: 'jetzt',
    hintLabel: 'Tipp:',
    bestSoFar: (best, par) => `Bester Stand: ${best} Befehl${best === 1 ? '' : 'e'} · ideal: ${par}`,
    idealSolution: (par) => `Ideale Lösung: ${par} Befehl${par === 1 ? '' : 'e'} (weniger oder gleich ist ausgezeichnet)`,
    youAreLearning: 'Du lernst gerade',
    fieldNotesTitle: 'In der Praxis (Feldnotizen)',

    usageLevel: 'Aufruf: level <id>   z.B. level first-name',
    unknownLevel: (id) => `Unbekanntes Level: ${id}`,
    guideRight: 'Der Live-Leitfaden ist immer an der Seite.',
    hintsLevelsOnly: 'Tipps gibt es nur im Level-Modus.',
    metaSolution: (s) => `Lösung:\n${s}`,
    nothingToUndo: 'Nichts rückgängig zu machen.',
    undid: 'Letztes Statement rückgängig gemacht.',
    envReset: 'Umgebung zurückgesetzt.',
    unknownCommand: (c) => `Unbekannter Befehl: ${c}`,
    golf: (used, par) => `Befehle: ${used} · ideal: ${par}`,
    metaHint: (h) => `Tipp: ${h}`,

    levelsTitle: 'Level',
    levelsIntro:
      'Wähle eine Herausforderung. Neu hier? Fang oben an — <strong>▶ Hello, world</strong> — und arbeite dich nach unten. Der Kurs baut von einfachem Python über das Speichermodell bis zu den Bibliotheken auf.',
    howToRead: 'So liest du',
    legendPar: 'ideale Befehlzahl',
    legendSolved: 'gelöst, beste Befehle',
    legendDifficulty: 'Schwierigkeit, 1–5',
    legendStart: 'hier starten, wenn du neu bist',
    deepLessonBtn: 'Tiefe Lektion',
    deepLessonTitle: (title) => `Die komplette ${title}-Lektion lesen (Beginner→Master)`,
    close: 'Schließen',
    closePrimary: 'Schließen',

    whatThisTeaches: 'Was das lehrt',
    inProduction: 'In der Produktion',
    hintColon: 'Tipp:',
    deepLessonAction: 'Tiefe Lektion',
    deepLessonModalTitle: (title) => `${title} — tiefe Lektion`,

    uiGuideTitle: 'UI-Führer — was jeder Teil macht',
    uiHelpMapTitle: 'Seitenplan — was jeder UI-Bereich tut',
    uiHelpCommands: 'Befehle: `help` · `levels` · `lesson` · `hint` · `solution` · `undo` · `reset`',
    highlightThis: 'Hervorheben',
    useIt: 'Nutzung:',
    helpSections: [
      {
        id: 'level-title',
        selector: '.level-title',
        title: 'Aktuelle Level-Leiste',
        what: 'Zeigt die Level-Nummer und den Namen, z. B. **Level 1 · Hello, world**.',
        how: 'Lies sie, um zu sehen, wo du im Kurs bist.',
      },
      {
        id: 'menu',
        selector: '.nav-toggle',
        title: 'Menü (≡)',
        what:
          'Öffnet die Aktionstasten: **Level** (der gesamte Katalog), **Lektion** (Lehre dieses Levels erneut abspielen), **Leitfaden**, **Tipp**, **Lösung**, **Rückgängig**, **Zurücksetzen**, **Sandbox** und **Hilfe** (dieser Führer).',
        how: 'Tippe darauf, um die Tasten zu zeigen — **Level** ist die komplette Kurskarte.',
      },
      {
        id: 'board',
        selector: '.board-tabs',
        title: 'Board-Tabs — Memory / Plot / RAM',
        what:
          'Drei Linsen auf denselben Lauf: **Memory** ist der Live-Objektgraph (Stack-Frames, Heap, bernsteinfarbene Referenzkanten), **RAM** die Speicherkarte (Adressen, Bytes, Referenzzahlen), **Plot** für die Plotting-Level.',
        how: 'Wechsle die Tabs, um dasselbe aus einem anderen Winkel zu sehen.',
      },
      {
        id: 'canvas',
        selector: '.board-body',
        title: 'Das Canvas',
        what: 'Dort, wo Python vor deinen Augen läuft: Namen, Objekte und die Referenzen zwischen ihnen, live gezeichnet.',
        how: 'Beobachte es nach jedem Statement.',
      },
      {
        id: 'step',
        selector: '#step-bar',
        title: 'Schritt-Leiste — eine Schleife sehen',
        what: 'Nach einem Lauf ⏮ ◀ ▶ ⏭ das Programm auf dem Canvas Schritt für Schritt abspielen.',
        how: 'Auf den Schleifen-Level `for` / `while` über die Daten laufen sehen.',
      },
      {
        id: 'terminal',
        selector: '#terminal',
        title: 'Konsole',
        what:
          'Tippe Python hier ein und drücke **Enter**. **Tab** vervollständigt; die Konsole nimmt auch Meta-Befehle wie `levels`, `hint`, `solution`, `undo`, `reset` an.',
        how: 'Hier löst du das Level tatsächlich.',
      },
      {
        id: 'dock',
        selector: '.dock',
        title: 'Leitfaden-Panel (rechts, immer sichtbar)',
        what:
          'Der Live-Begleiter: was du lernst, Feldnotizen, die ideale Befehlzahl und eine Schritt-für-Schritt-Checkliste mit dem aktuellen, hervorgehobenen Schritt.',
        how: 'Behalte es beim Tippen im Blick; **Tipp** gibt Hilfe, wenn du feststeckst.',
      },
      {
        id: 'links',
        selector: '.toolbar-links',
        title: 'GitHub & Unterstützung',
        what: 'Quellcode-Repository plus das Unterstützung-Menü mit Buy-Me-A-Coffee und Coffee Bede.',
        how: 'Alle Links öffnen sich in einem neuen Tab.',
      },
    ],

    welcomeTitle: 'Willkommen bei learnpython',
    welcomeIntro: 'Interaktiver **Python**-Kurs — Sandbox + geführte Levels.',
    welcomeBoard: 'Die Kanäle **Memory · Plot · RAM** zeigen dein Programm live: Namen, Objekte und die Referenzen zwischen ihnen, gezeichnet auf dem Canvas.',
    welcomeTracks: '- Grundlagen: print, ein Wert, ein Name, eine Zeichenkette\n- Steuerung: if, for, while\n- Funktionen & Frames\n- Speichermodell: Namen, Container, Mutation, Aliasing, Kopie, Iteratoren\n- Bibliotheken: NumPy, Pandas, Plotting\n- Parallelität: asyncio, threading',
    welcomeMeta: 'Meta: `levels`, `lesson`, `hint`, `show solution`, `undo`.',
    welcomeLevelsCount: (n) => `**${n}** Levels enthalten. Öffne die Levels zum Starten oder bleib in der Sandbox.`,
    welcomeWhat: '**Was ist learn-python?**',
    welcomeWhatBody: 'Ein Browser-Labor für Python: Tippe echte Anweisungen und beobachte den Speicher des Programms — Stack, Heap und Referenzkanten — live. Nichts zu installieren.',
    welcomePublisher: '**Veröffentlicher**',
    welcomePublisherBody: 'Veröffentlicht und gepflegt von **Ali Sadeghi Aghili** — Entwickler, Data/ML-Ingenieur. [linktr.ee/aliaghili](https://linktr.ee/aliaghili)',
    welcomeGithub: '- [GitHub — Quellcode & Issues](https://github.com/alisadeghiaghili/learn-python)',
    welcomeSupport: 'Unterstütze den Veröffentlicher: [Buy Me a Coffee](https://www.buymeacoffee.com/alisadeghil) · [Coffee Bede](https://www.coffeebede.com/alisadeghiaghili)',
    sandboxAction: 'Sandbox',
    openLevelsAction: 'Level öffnen',

    okLevelComplete: (golf) => `Level geschafft — ${golf}.`,
    golfOnPar: 'auf oder unter dem Idealwert',
    golfStatements: (n, par) => `${n} Befehl${n === 1 ? '' : 'e'} (ideal ${par})`,
    celebrateTitle: 'Level geschafft',
    celebrateBadge: 'Level klar',
    celebrateNext: (name) => `Als Nächstes: **${name}**`,
    celebrateEnd: 'Du bist am Ende dieses Pakets angelangt.',
    celebrateStats: (n, par) => `${n} Befehl${n === 1 ? '' : 'e'} · ideal ${par}`,
    keepGoing: 'Weitermachen',
    nextAction: (name) => `Weiter: ${name}`,
    browseLevels: 'Level durchsuchen',
  },
  seriesTitles: { ...deG1.seriesTitles, ...deG2.seriesTitles, ...deG3.seriesTitles, ...deG4.seriesTitles, ...deG5.seriesTitles },
  deepLessons: { ...deG1.deepLessons, ...deG2.deepLessons, ...deG3.deepLessons, ...deG4.deepLessons, ...deG5.deepLessons },
  levels: { ...deG1.levels, ...deG2.levels, ...deG3.levels, ...deG4.levels, ...deG5.levels },
};
