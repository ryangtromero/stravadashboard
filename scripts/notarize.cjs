const { notarize } = require('@electron/notarize');

exports.default = async function notarizeApp(context) {
  const { electronPlatformName, appOutDir, packager } = context;
  if (electronPlatformName !== 'darwin') return;

  const appName = packager.appInfo.productFilename;
  const hasApiKey = process.env.APPLE_API_KEY && process.env.APPLE_API_KEY_ID;
  const hasAppleId = process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID;

  if (!hasApiKey && !hasAppleId) {
    console.log('Skipping notarization: no Apple notarization credentials found.');
    return;
  }

  const appPath = `${appOutDir}/${appName}.app`;

  if (hasApiKey) {
    await notarize({
      appPath,
      key: process.env.APPLE_API_KEY,
      keyId: process.env.APPLE_API_KEY_ID,
      issuer: process.env.APPLE_API_ISSUER
    });
    return;
  }

  await notarize({
    appPath,
    appleId: process.env.APPLE_ID,
    appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
    teamId: process.env.APPLE_TEAM_ID
  });
};
