/**
 * @license
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import {getBrowserVersion} from '../gather/driver/environment.js';

const NO_THROTTLING_METRICS = {
  latency: 0,
  downloadThroughput: 0,
  uploadThroughput: 0,
  offline: false,
};

const NO_CPU_THROTTLE_METRICS = {
  rate: 1,
};

const CHROME_VERSION_REGEX = /(Chrome\/)[\d.]+/;

// The desktop platforms Chrome runs on, as they appear in its useragent and in its client hints.
const DESKTOP_PLATFORMS = [
  {platform: 'Windows', pattern: /Windows NT ([\d.]+)/},
  {platform: 'macOS', pattern: /Mac OS X ([\d_.]+)/},
  {platform: 'Chrome OS', pattern: /CrOS \S+ ([\d.]+)/},
  {platform: 'Linux', pattern: /Linux/},
];

/**
 * Reads the device out of a Chrome useragent, so that the client hints can describe the same one.
 * @param {string} userAgent
 * @return {LH.Crdp.Emulation.UserAgentMetadata|undefined}
 */
function parseUseragentPlatform(userAgent) {
  // The platform is the first comment of the useragent. Device models can have parentheses too,
  // e.g. `(Linux; Android 11; moto g power (2022)) AppleWebKit/537.36`.
  const [, platformInfo, productInfo] = userAgent.match(/\((.+?)\) AppleWebKit\/(.*)/) || [];
  if (!platformInfo) return undefined;

  // Chrome on a phone has a `Mobile` token before `Safari/537.36`. Other Chromium browsers can put
  // a token of their own in front of it, e.g. `Chrome/78.0.3904.108 UCBrowser/13.4.0.1306 Mobile`.
  const mobile = / Mobile(?: |$)/.test(productInfo);

  // e.g. `Linux; Android 4.3; Nexus 7 Build/JSS15Q`, or with the locale that some browsers still
  // add: `Linux; U; Android 8.1.0; en-US; Nexus 6P Build/OPM7.181205.001`.
  const androidMatch =
    platformInfo.match(/Android ([\d.]+)(?:; [a-z]{2}[-_][a-zA-Z]{2}(?=;))?(?:; ([^;]+))?/);
  if (androidMatch) {
    const [, version, model = ''] = androidMatch;
    return {
      platform: 'Android',
      // Keep a minor version, so the `Android 11` of the default mobile useragent is still `11.0`.
      platformVersion: version.includes('.') ? version : `${version}.0`,
      architecture: '',
      model: model.replace(/ Build\/.*/, ''),
      mobile,
    };
  }

  for (const {platform, pattern} of DESKTOP_PLATFORMS) {
    const match = platformInfo.match(pattern);
    if (!match) continue;

    return {
      platform,
      platformVersion: (match[1] || '').replace(/_/g, '.'),
      architecture: /aarch64|arm/i.test(platformInfo) ? 'arm' : 'x86',
      model: '',
      mobile,
    };
  }

  return undefined;
}

/**
 * @param {string} userAgent
 * @param {string} fullVersion
 * @param {LH.Config.Settings['formFactor']} formFactor
 * @return {LH.Crdp.Emulation.SetUserAgentOverrideRequest['userAgentMetadata']}
 */
function parseUseragentIntoMetadata(userAgent, fullVersion, formFactor) {
  // Only Chromium-based browsers send client hints. A custom useragent for any other browser
  // (e.g. Safari or Firefox) should not be accompanied by Chrome's.
  if (!CHROME_VERSION_REGEX.test(userAgent)) return undefined;

  const [version] = fullVersion.split('.', 1);
  const brands = [
    {brand: 'Chromium', version},
    {brand: 'Google Chrome', version},
  ];

  const motoGPowerDetails = {
    platform: 'Android',
    platformVersion: '11.0',
    architecture: '',
    model: 'moto g power (2022)',
    mobile: true,
  };
  const macDesktopDetails = {
    platform: 'macOS',
    platformVersion: '10.15.7',
    architecture: 'x86',
    model: '',
    mobile: false,
  };

  return {
    brands,
    fullVersion,
    // Config users can supply a custom useragent, so the client hints have to describe whatever
    // device is in it. If that can't be determined, assume the default device of the form factor.
    // TODO: Determine how to thoughtfully expose this metadata/client-hints configurability.
    // See https://github.com/GoogleChrome/lighthouse/issues/15042
    ...(parseUseragentPlatform(userAgent) ||
      (formFactor === 'mobile' ? motoGPowerDetails : macDesktopDetails)),
  };
}

/**
 * Tweak a useragent to have the milestone match the host's Chrome version.
 * @param {LH.Gatherer.ProtocolSession} session
 * @param {string} userAgent
 * @returns {Promise<{tweakedUA: string, fullVersion: string}>}
 */
async function matchHostUAVersion(session, userAgent) {
  const {milestone} = await getBrowserVersion(session);
  const tweakedUA = userAgent.replace(CHROME_VERSION_REGEX, `$1${milestone}.0.0.0`);
  const fullVersion = `${milestone}.0.0.0`;
  return {tweakedUA, fullVersion};
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @param {LH.Config.Settings} settings
 * @return {Promise<void>}
 */
async function emulate(session, settings) {
  if (settings.emulatedUserAgent !== false) {
    const userAgent = /** @type {string} */ (settings.emulatedUserAgent);
    const {tweakedUA, fullVersion} = await matchHostUAVersion(session, userAgent);
    await session.sendCommand('Network.setUserAgentOverride', {
      userAgent: tweakedUA,
      userAgentMetadata: parseUseragentIntoMetadata(tweakedUA, fullVersion, settings.formFactor),
    });
  }
  // See devtools-entry for one usecase for disabling screenEmulation
  if (settings.screenEmulation.disabled !== true) {
    const {width, height, deviceScaleFactor, mobile} = settings.screenEmulation;
    const params = {width, height, deviceScaleFactor, mobile};
    await session.sendCommand('Emulation.setDeviceMetricsOverride', params);
    await session.sendCommand('Emulation.setTouchEmulationEnabled', {
      enabled: params.mobile,
    });
  }
}

/**
 * Sets the throttling options specified in config settings, clearing existing network throttling if
 * throttlingMethod is not `devtools` (but not CPU throttling, suspected requirement of WPT-compat).
 *
 * @param {LH.Gatherer.ProtocolSession} session
 * @param {LH.Config.Settings} settings
 * @return {Promise<void>}
 */
async function throttle(session, settings) {
  if (settings.throttlingMethod !== 'devtools') return clearNetworkThrottling(session);

  await Promise.all([
    enableNetworkThrottling(session, settings.throttling),
    enableCPUThrottling(session, settings.throttling),
  ]);
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @return {Promise<void>}
 */
async function clearThrottling(session) {
  await Promise.all([clearNetworkThrottling(session), clearCPUThrottling(session)]);
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @param {Required<LH.ThrottlingSettings>} throttlingSettings
 * @return {Promise<void>}
 */
function enableNetworkThrottling(session, throttlingSettings) {
  /** @type {LH.Crdp.Network.EmulateNetworkConditionsRequest} */
  const conditions = {
    offline: false,
    latency: throttlingSettings.requestLatencyMs || 0,
    downloadThroughput: throttlingSettings.downloadThroughputKbps || 0,
    uploadThroughput: throttlingSettings.uploadThroughputKbps || 0,
  };

  // DevTools expects throughput in bytes per second rather than kbps
  conditions.downloadThroughput = Math.floor(conditions.downloadThroughput * 1024 / 8);
  conditions.uploadThroughput = Math.floor(conditions.uploadThroughput * 1024 / 8);
  return session.sendCommand('Network.emulateNetworkConditions', conditions);
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @return {Promise<void>}
 */
function clearNetworkThrottling(session) {
  return session.sendCommandAndIgnore('Network.emulateNetworkConditions', NO_THROTTLING_METRICS);
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @param {Required<LH.ThrottlingSettings>} throttlingSettings
 * @return {Promise<void>}
 */
function enableCPUThrottling(session, throttlingSettings) {
  const rate = throttlingSettings.cpuSlowdownMultiplier;
  return session.sendCommand('Emulation.setCPUThrottlingRate', {rate});
}

/**
 * @param {LH.Gatherer.ProtocolSession} session
 * @return {Promise<void>}
 */
function clearCPUThrottling(session) {
  return session.sendCommandAndIgnore('Emulation.setCPUThrottlingRate', NO_CPU_THROTTLE_METRICS);
}

export {
  emulate,
  throttle,
  clearThrottling,
  enableNetworkThrottling,
  clearNetworkThrottling,
  enableCPUThrottling,
  clearCPUThrottling,
  matchHostUAVersion,
};
