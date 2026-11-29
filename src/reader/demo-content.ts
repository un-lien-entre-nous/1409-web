/**
 * demo-content.ts — Lectura bilingüe/multilingüe de bienvenida para probar al
 * instante en el celular palabras, oraciones completas, fórmulas KaTeX, tablas,
 * Autopilot y Texto en foco con 1409.
 */

export const DEMO_MARKDOWN = `# Reading Without Borders · Guía interactiva 1409

Welcome to your personal web reader powered by **1409**. Every paragraph below is real text so you can test word translation, **complete sentence translation**, Focus mode, and full-page Autopilot right from your phone.

## How to translate while reading

Language learning happens naturally when you read authentic articles, books, and notes without breaking your flow. Try double-tapping any single word in this paragraph to flip it into your language, and tap it again anytime to see the original word.

Want to translate a **complete sentence** effortlessly on mobile? Switch the bottom pill from **2× Palabra** to **2× Oración** (or triple-tap any sentence), or select any phrase to summon the floating action bar. Dr. Smith et al. showed in Fig. 2 that contextual sentence reading improves retention dramatically compared to isolated flashcards.

> "The limits of my language mean the limits of my world, yet every translated sentence opens a new window of understanding."

## OCR Notes, Tables & Equations

When you upload a \`.zip\` from your OCR workflow (with \`raw.md\` or \`clean.md\` and an \`images/\` folder) or a \`.md\` note, equations stay crisp while surrounding explanations remain 100% translatable:

For any continuous distribution with density $f(x)$, the expected value satisfies $\\mathbb{E}[X] = \\int_{-\\infty}^{\\infty} x \\, f(x) \\, dx$, and the Gaussian integral evaluates cleanly to:

$$
\\int_{-\\infty}^{\\infty} e^{-x^2} \\, dx = \\sqrt{\\pi}
$$

| Feature | Mobile Gesture | Desktop Shortcut |
| :--- | :--- | :--- |
| Single word | Double tap (\`2× Palabra\`) | \`Alt + Double click\` |
| Complete sentence | \`2× Oración\` / Triple tap / Pill | Select + \`Ctrl + Shift + K\` |
| Visible page + Autopilot | **Página** button in dock | \`Ctrl + Shift + L\` |
| Text in Focus modal | Select + **Foco** in pill | \`Ctrl + Shift + F\` |
| Flip all (Original ⇄ Trad) | **1 ⇄ 2** button in dock | \`Ctrl + Shift + 1 / 2\` |

## Un petit détour polyglotte

La lecture attentive transforme chaque page en un dialogue silencieux entre l'auteur et le lecteur. Même quelques minutes par jour suffisent pour apprivoiser un vocabulaire riche et nuancé.
`;
