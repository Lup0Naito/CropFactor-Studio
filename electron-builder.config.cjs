const targetPlatform = (process.env.BUILD_TARGET || process.platform).toLowerCase();
const isMacTarget = targetPlatform === 'mac' || targetPlatform === 'darwin';

const files = [
  'dist/**/*',
  'electron/**/*',
  'build/icon.png',
  'build/icon-mac.png',
  ...(isMacTarget
    ? [
        '!node_modules/onnxruntime-node/bin/napi-v6/win32/**',
        '!node_modules/onnxruntime-node/bin/napi-v6/linux/**',
      ]
    : [
        '!node_modules/onnxruntime-node/bin/napi-v6/darwin/**',
        '!node_modules/onnxruntime-node/bin/napi-v6/linux/**',
        '!node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/**',
      ]),
];

/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'com.cropfactor.studio',
  productName: 'Cropfactor Studio',
  directories: {
    output: 'release',
  },
  files,
  asarUnpack: ['node_modules/onnxruntime-node/**'],
  mac: {
    category: 'public.app-category.photography',
    icon: 'build/icon-mac.png',
    hardenedRuntime: true,
    gatekeeperAssess: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    target: [
      { target: 'dmg', arch: ['arm64'] },
      { target: 'zip', arch: ['arm64'] },
    ],
    artifactName: 'Cropfactor-Studio-${version}-mac-${arch}.${ext}',
  },
  dmg: {
    title: 'Cropfactor Studio ${version}',
    contents: [
      { x: 140, y: 180, type: 'file' },
      { x: 400, y: 180, type: 'link', path: '/Applications' },
    ],
  },
  win: {
    icon: 'build/icon.ico',
    target: ['portable', 'nsis'],
  },
  nsis: {
    oneClick: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    shortcutName: 'Cropfactor Studio',
  },
  portable: {
    artifactName: 'Cropfactor-Studio-${version}-Portable.exe',
  },
};
