'use strict';
const { Provider } = require('electron-updater/out/providers/Provider');

const LATEST = 'https://api.github.com/repos/lokeshramchand-ctrl/LoMu/releases/latest';

class ReleaseProvider extends Provider {
  constructor(options, updater, runtimeOptions) {
    super(runtimeOptions);
  }

  async getLatestVersion() {
    const body = await this.httpRequest(new URL(LATEST), { accept: 'application/vnd.github+json' });
    const release = JSON.parse(body);
    const ext = process.platform === 'darwin' ? '.dmg' : '.exe';
    const asset = (release.assets || []).find((a) => a.name.startsWith('LoMu-') && a.name.endsWith(ext));
    if (!asset) throw new Error(`The latest release has no ${ext} installer`);
    const sha2 = String(asset.digest || '').replace(/^sha256:/, '');
    if (!sha2) throw new Error(`${asset.name} has no checksum, refusing to install it`);
    return {
      version: String(release.tag_name).replace(/^v/, ''),
      releaseDate: release.published_at,
      path: asset.name,
      sha512: '',
      files: [{ url: asset.browser_download_url, size: asset.size, sha2 }],
    };
  }

  resolveFiles(info) {
    return info.files.map((f) => ({ url: new URL(f.url), info: f }));
  }
}

module.exports = { ReleaseProvider };
