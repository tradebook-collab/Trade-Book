import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

if (Capacitor.isNativePlatform()) {
  const originalWindowOpen = window.open.bind(window);
  const MAX_SHARE_EXPORT_BYTES = 20 * 1024 * 1024;

  function openExternal(rawUrl) {
    try {
      const url = new URL(String(rawUrl || ''), window.location.href);
      if (url.protocol === 'https:' || url.protocol === 'http:') {
        Browser.open({ url: url.href }).catch(error => {
          console.error('TradeBook could not open the external browser:', error);
          window.alert('Could not open this link. Please try again.');
        });
        return true;
      }
    } catch (error) {
      console.warn('TradeBook ignored an invalid external URL:', error);
    }
    return false;
  }

  window.open = function (url, target, features) {
    if (String(target || '').toLowerCase() === '_blank' && openExternal(url)) return null;
    return originalWindowOpen(url, target, features);
  };

  function fileToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error || new Error('Could not read the export file.'));
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        if (comma < 0) return reject(new Error('Could not encode the export file.'));
        resolve(result.slice(comma + 1));
      };
      reader.readAsDataURL(blob);
    });
  }

  function safeFileName(value) {
    const cleaned = String(value || 'TradeBook-Export')
      .replace(/[\\\\/:*?"<>|\\u0000-\\u001f]/g, '_').trim();
    return (cleaned || 'TradeBook-Export').slice(0, 120);
  }

  document.addEventListener('click', async event => {
    const target = event.target instanceof Element ? event.target : null;
    const anchor = target?.closest('a[download]');
    if (!anchor) return;

    const href = anchor.href || '';
    if (!href || href.startsWith('javascript:')) return;

    event.preventDefault();
    event.stopPropagation();

    try {
      const response = await fetch(href);
      if (!response.ok) throw new Error('Export request failed (' + response.status + ').');
      const blob = await response.blob();
      if (blob.size > MAX_SHARE_EXPORT_BYTES) {
        throw new Error('This export is larger than 20 MB. Use TradeBook in Chrome for this large file.');
      }
      const data = await fileToBase64(blob);
      const fileName = safeFileName(anchor.download || 'TradeBook-Export');
      const saved = await Filesystem.writeFile({
        path: 'TradeBook-Exports/' + fileName,
        data: data,
        directory: Directory.Cache,
        recursive: true
      });
      await Share.share({
        title: fileName,
        text: 'Exported from TradeBook',
        files: [saved.uri],
        dialogTitle: 'Save or share TradeBook export'
      });
    } catch (error) {
      console.error('TradeBook export failed:', error);
      window.alert(error?.message || 'TradeBook could not export this file.');
    }
  }, true);

  App.addListener('backButton', ({ canGoBack }) => {
    if (canGoBack) window.history.back();
    else App.exitApp();
  }).catch(error => console.warn('TradeBook back-button handler unavailable:', error));
}
