module.exports = {
  name: '__TITLE__', slug: '__SLUG__', version: process.env.EXACT_VERSION || '1.0.0',
  ios: { bundleIdentifier: '__BUNDLE__' },
  android: { package: '__BUNDLE__' },
  extra: { eas: { projectId: 'YOUR-EXPO-PROJECT-ID' } },
};
