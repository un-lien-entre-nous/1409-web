import { browser } from 'wxt/browser';

import { PAGE_MEMORY_KEY } from '~/core/page-memory';

import { mountOptions } from './view';
import './style.css';

const controller = mountOptions(
  document,
  (message) => browser.runtime.sendMessage(message),
  {
    get: (key) => browser.storage.local.get(key),
    set: (values) => browser.storage.local.set(values),
  },
);

browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.persistPageTranslations) {
    controller.syncPersistFlag(Boolean(changes.persistPageTranslations.newValue));
  }
  if (changes[PAGE_MEMORY_KEY]) {
    void controller.refresh();
  }
});
