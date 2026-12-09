/**
 * Entry point: mount the App shell into #app. The engine is synchronous, so
 * there is no async boot — the app is ready as soon as it constructs, and
 * the boot splash (index.html) is dismissed right after.
 */

import './style.css';
import { App } from './ui/app';
import { initLocale, applyDocumentLocale } from './i18n';
import { armBootFallback, hideBootSplash } from './boot';

initLocale();
applyDocumentLocale();
armBootFallback();

const root = document.querySelector<HTMLElement>('#app');
if (!root) throw new Error('#app root element missing');

const app = new App(root);
hideBootSplash();

// Expose on window for interactive debugging
(window as unknown as { learnPythonApp: App }).learnPythonApp = app;
