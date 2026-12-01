// One explicit source-to-destination map for every file Studio borrows from Study.
// `prepare-studio` copies it; `check` compares it byte for byte. Neither may drift
// from the other, so both read this list instead of repeating it.

export const SHARED_MODULES = [
  'core.js',
  'schema.js',
  'pack-compat.js',
  'default-pack.js',
  'zip.js',
  'archive.js',
  'archive-worker.js',
  'dom.js',
  'credits.js',
  'annotation-view.js',
  'appearance.js',
  'viewer.js',
  'case-interpretation.js',
  'sw-client.js',
  'onboarding.js',
  'settings-common.js',
];

export const SHARED_ICONS = [
  'icon.svg',
  'icon-192.png',
  'icon-512.png',
  'maskable-512.png',
  'apple-touch-icon.png',
];

// `from` is authoritative and lives in `dist/`; `to` is generated.
export function sharedFiles() {
  return [
    ...SHARED_MODULES.map(name => ({ from: `dist/js/${name}`, to: `studio/lib/${name}` })),
    ...SHARED_ICONS.map(name => ({ from: `dist/icons/${name}`, to: `studio/icons/${name}` })),
    { from: 'dist/styles.css', to: 'studio/base.css' },
  ];
}
