/**
 * @license
 * Copyright 2019 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import * as emulation from '../../lib/emulation.js';
import * as constants from '../../config/constants.js';
import {createMockSession} from '../gather/mock-driver.js';

describe('emulation', () => {
  describe('emulate', () => {
    let session;

    beforeEach(() => {
      session = createMockSession();
      session.sendCommand
        .mockResponse('Network.setUserAgentOverride')
        .mockResponse('Emulation.setDeviceMetricsOverride')
        .mockResponse('Emulation.setTouchEmulationEnabled')
        .mockResponse('Browser.getVersion', {
          protocolVersion: '1.3',
          // This matches the UA in constants for easier snapshotting.
          product: 'Chrome/136.0.0.0',
          revision: '@1bbc3cb89f49c1e317f65ea88795d2a87b4b9a13',
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
            '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36',
          jsVersion: '14.2.72',
        });
    });

    /**
     * @param {LH.SharedFlagsSettings['formFactor']} formFactor
     * @param {LH.SharedFlagsSettings['screenEmulation']} screenEmulation
     * @param {LH.SharedFlagsSettings['emulatedUserAgent']} emulatedUserAgent
     */
    const getSettings = (formFactor, screenEmulation, emulatedUserAgent) => ({
      formFactor: formFactor,
      screenEmulation,
      emulatedUserAgent: emulatedUserAgent === undefined ? constants.userAgents[formFactor] : false,
    });

    const metrics = constants.screenEmulationMetrics;

    it('default: mobile w/ screenEmulation', async () => {
      await emulation.emulate(session, getSettings('mobile', metrics.mobile));

      const uaArgs = session.sendCommand.findInvocation('Network.setUserAgentOverride');
      expect(uaArgs).toMatchObject({
        userAgent: constants.userAgents.mobile,
        userAgentMetadata: {
          mobile: true,
          platform: 'Android',
        },
      });

      const emulateArgs = session.sendCommand.findInvocation(
        'Emulation.setDeviceMetricsOverride'
      );
      expect(emulateArgs).toMatchObject({mobile: true});
    });

    it('default desktop: w/ desktop screen emu', async () => {
      await emulation.emulate(session, getSettings('desktop', metrics.desktop));

      const uaArgs = session.sendCommand.findInvocation('Network.setUserAgentOverride');
      expect(uaArgs).toMatchObject({
        userAgent: constants.userAgents.desktop,
        userAgentMetadata: {
          mobile: false,
          platform: 'macOS',
        },
      });

      const emulateArgs = session.sendCommand.findInvocation(
        'Emulation.setDeviceMetricsOverride'
      );
      expect(emulateArgs).toMatchObject({
        mobile: metrics.desktop.mobile,
        width: metrics.desktop.width,
        height: metrics.desktop.height,
        deviceScaleFactor: metrics.desktop.deviceScaleFactor,
      });
      expect(emulateArgs).toMatchObject({mobile: false});
    });

    it('mobile but screenEmu disabled (scenarios: on-device or external emu applied)', async () => {
      await emulation.emulate(session, getSettings('mobile', {disabled: true}));
      const uaArgs = session.sendCommand.findInvocation('Network.setUserAgentOverride');
      expect(uaArgs).toMatchObject({userAgent: constants.userAgents.mobile});

      expect(session.sendCommand).not.toHaveBeenCalledWith(
        'Emulation.setDeviceMetricsOverride',
        expect.anything()
      );
    });

    it('desktop but screenEmu disabled (scenario: DevTools  or external emu applied)', async () => {
      await emulation.emulate(session, getSettings('desktop', {disabled: true}));
      const uaArgs = session.sendCommand.findInvocation('Network.setUserAgentOverride');
      expect(uaArgs).toMatchObject({userAgent: constants.userAgents.desktop});

      expect(session.sendCommand).not.toHaveBeenCalledWith(
        'Emulation.setDeviceMetricsOverride',
        expect.anything()
      );
    });

    it('mobile but UA emu disabled', async () => {
      await emulation.emulate(session, getSettings('mobile', metrics.mobile, false));

      expect(session.sendCommand).not.toHaveBeenCalledWith(
        'Network.setUserAgentOverride',
        expect.anything()
      );

      const emulateArgs = session.sendCommand.findInvocation(
        'Emulation.setDeviceMetricsOverride'
      );
      expect(emulateArgs).toMatchObject({
        mobile: metrics.mobile.mobile,
        width: metrics.mobile.width,
        height: metrics.mobile.height,
        deviceScaleFactor: metrics.mobile.deviceScaleFactor,
      });
      expect(emulateArgs).toMatchObject({mobile: true});
    });

    it('desktop but UA emu disabled', async () => {
      await emulation.emulate(session, getSettings('desktop', metrics.desktop, false));

      expect(session.sendCommand).not.toHaveBeenCalledWith(
        'Network.setUserAgentOverride',
        expect.anything()
      );

      const emulateArgs = session.sendCommand.findInvocation(
        'Emulation.setDeviceMetricsOverride'
      );
      expect(emulateArgs).toMatchObject({
        mobile: metrics.desktop.mobile,
        width: metrics.desktop.width,
        height: metrics.desktop.height,
        deviceScaleFactor: metrics.desktop.deviceScaleFactor,
      });
      expect(emulateArgs).toMatchObject({mobile: false});
    });

    describe('client hints', () => {
      /**
       * @param {string} emulatedUserAgent
       * @param {LH.SharedFlagsSettings['formFactor']} formFactor
       */
      async function getUserAgentOverride(emulatedUserAgent, formFactor) {
        const settings = getSettings(formFactor, metrics[formFactor], false);
        settings.emulatedUserAgent = emulatedUserAgent;
        await emulation.emulate(session, settings);
        return session.sendCommand.findInvocation('Network.setUserAgentOverride');
      }

      // Matches the host version in the `Browser.getVersion` mock.
      const chromeBrands = {
        brands: [
          {brand: 'Chromium', version: '136'},
          {brand: 'Google Chrome', version: '136'},
        ],
        fullVersion: '136.0.0.0',
      };
      const motoGPowerMetadata = {
        ...chromeBrands,
        platform: 'Android',
        platformVersion: '11.0',
        architecture: '',
        model: 'moto g power (2022)',
        mobile: true,
      };
      const macDesktopMetadata = {
        ...chromeBrands,
        platform: 'macOS',
        platformVersion: '10.15.7',
        architecture: 'x86',
        model: '',
        mobile: false,
      };

      it('default mobile UA', async () => {
        const uaArgs = await getUserAgentOverride(constants.userAgents.mobile, 'mobile');
        expect(uaArgs.userAgentMetadata).toEqual(motoGPowerMetadata);
      });

      it('default desktop UA', async () => {
        const uaArgs = await getUserAgentOverride(constants.userAgents.desktop, 'desktop');
        expect(uaArgs.userAgentMetadata).toEqual(macDesktopMetadata);
      });

      it('default mobile UA with a desktop form factor', async () => {
        // `formFactor` doesn't control emulation, so the client hints still match the UA.
        const uaArgs = await getUserAgentOverride(constants.userAgents.mobile, 'desktop');
        expect(uaArgs.userAgentMetadata).toEqual(motoGPowerMetadata);
      });

      it('custom chrome UA', async () => {
        const chromeTablet = 'Mozilla/5.0 (Linux; Android 4.3; Nexus 7 Build/JSS15Q) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/30.0.1599.92 Safari/537.36'; // eslint-disable-line max-len
        const uaArgs = await getUserAgentOverride(chromeTablet, 'desktop');
        expect(uaArgs).toEqual({
          userAgent: chromeTablet.replace('Chrome/30.0.1599.92', 'Chrome/136.0.0.0'),
          userAgentMetadata: {
            ...chromeBrands,
            platform: 'Android',
            platformVersion: '4.3',
            architecture: '',
            model: 'Nexus 7',
            mobile: false,
          },
        });
      });

      // The platform as it appears in a Chrome UA, and the client hints that describe it.
      // [platformInfo, mobile, platform, platformVersion, architecture, model]
      const chromePlatforms = [
        ['Linux; Android 13; Pixel 7', true, 'Android', '13.0', '', 'Pixel 7'],
        ['Linux; Android 10; K', true, 'Android', '10.0', '', 'K'],
        ['Linux; Android 6.0.1; Moto G (4)', true, 'Android', '6.0.1', '', 'Moto G (4)'],
        ['Linux; Android 12; Pixel 6 Build/SQ3A.22; wv', true, 'Android', '12.0', '', 'Pixel 6'],
        ['Linux; Android 8.1.0; SM-T837A', false, 'Android', '8.1.0', '', 'SM-T837A'],
        ['Linux; Android 10', true, 'Android', '10.0', '', ''],
        ['Windows NT 10.0; Win64; x64', false, 'Windows', '10.0', 'x86', ''],
        ['Macintosh; Intel Mac OS X 14_6_1', false, 'macOS', '14.6.1', 'x86', ''],
        ['X11; Linux x86_64', false, 'Linux', '', 'x86', ''],
        ['X11; Linux aarch64', false, 'Linux', '', 'arm', ''],
        ['Windows NT 10.0; ARM64', false, 'Windows', '10.0', 'arm', ''],
        ['X11; CrOS x86_64 14541.0.0', false, 'Chrome OS', '14541.0.0', 'x86', ''],
      ];

      for (const [platformInfo, mobile, ...hints] of chromePlatforms) {
        it(`custom chrome UA on "${platformInfo}"`, async () => {
          const userAgent = `Mozilla/5.0 (${platformInfo}) AppleWebKit/537.36 ` +
            `(KHTML, like Gecko) Chrome/136.0.0.0 ${mobile ? 'Mobile ' : ''}Safari/537.36`;
          const [platform, platformVersion, architecture, model] = hints;

          // The client hints come from the UA, even if the form factor is not the same.
          const formFactor = mobile ? 'desktop' : 'mobile';
          const uaArgs = await getUserAgentOverride(userAgent, formFactor);
          expect(uaArgs).toEqual({
            userAgent,
            userAgentMetadata: {
              ...chromeBrands,
              platform,
              platformVersion,
              architecture,
              model,
              mobile,
            },
          });
        });
      }

      it('custom chrome UA with a product token before `Mobile`', async () => {
        // The "UC Browser - Android Mobile" preset of DevTools.
        const userAgent = 'Mozilla/5.0 (Linux; U; Android 8.1.0; en-US; Nexus 6P Build/OPM7.181205.001) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/136.0.0.0 UCBrowser/12.11.1.1197 Mobile Safari/537.36'; // eslint-disable-line max-len
        const uaArgs = await getUserAgentOverride(userAgent, 'desktop');
        expect(uaArgs).toEqual({
          userAgent,
          userAgentMetadata: {
            ...chromeBrands,
            platform: 'Android',
            platformVersion: '8.1.0',
            architecture: '',
            model: 'Nexus 6P',
            mobile: true,
          },
        });
      });

      it('custom chrome UA with an extra product token', async () => {
        const userAgent = `${constants.userAgents.mobile} MyMonitoring/1.0`;
        const uaArgs = await getUserAgentOverride(userAgent, 'mobile');
        expect(uaArgs).toEqual({userAgent, userAgentMetadata: motoGPowerMetadata});
      });

      // Without a platform to read, the hints are for the default device of the form factor.
      it('custom chrome UA on an unknown platform (mobile)', async () => {
        const userAgent = 'Mozilla/5.0 (Fuchsia) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36'; // eslint-disable-line max-len
        const uaArgs = await getUserAgentOverride(userAgent, 'mobile');
        expect(uaArgs).toEqual({userAgent, userAgentMetadata: motoGPowerMetadata});
      });

      it('custom chrome UA on an unknown platform (desktop)', async () => {
        const userAgent = 'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/136.0.0.0 Safari/537.36';
        const uaArgs = await getUserAgentOverride(userAgent, 'desktop');
        expect(uaArgs).toEqual({userAgent, userAgentMetadata: macDesktopMetadata});
      });

      // Only Chromium-based browsers send client hints.
      const nonChromeUAs = [
        {
          name: 'Firefox',
          formFactor: 'desktop',
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.14; rv:70.0) Gecko/20100101 Firefox/70.0', // eslint-disable-line max-len
        },
        {
          name: 'Safari on iOS',
          formFactor: 'mobile',
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', // eslint-disable-line max-len
        },
        {
          name: 'Chrome on iOS',
          formFactor: 'mobile',
          userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/136.0.7103.56 Mobile/15E148 Safari/604.1', // eslint-disable-line max-len
        },
        {
          name: 'Googlebot',
          formFactor: 'mobile',
          userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
        },
      ];

      for (const {name, formFactor, userAgent} of nonChromeUAs) {
        it(`custom non-chrome UA (${name})`, async () => {
          const uaArgs = await getUserAgentOverride(userAgent, formFactor);
          expect(uaArgs).toEqual({userAgent, userAgentMetadata: undefined});
        });
      }
    });
  });

  describe('matchHostUAVersion', () => {
    let session;

    beforeEach(() => {
      session = createMockSession();
      session.sendCommand
        .mockResponse('Browser.getVersion', {
          protocolVersion: '1.3',
          // 169 doesn't match what's in constants... So validate the emulation changes things.
          product: 'Chrome/169.0.0.0',
          revision: '@1bbc3cb89f49c1e317f65ea88795d2a87b4b9a13',
          userAgent:
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
            '(KHTML, like Gecko) Chrome/169.0.0.0 Safari/537.36',
          jsVersion: '14.2.72',
        });
    });

    it('should tweak the UA and return the full version', async () => {
      const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
        'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/103.0.5060.134 Safari/537.36';
      const {tweakedUA, fullVersion} = await emulation.matchHostUAVersion(session, ua);
      expect(tweakedUA).toEqual('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
      'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/169.0.0.0 Safari/537.36');
      expect(fullVersion).toEqual('169.0.0.0');
    });

    it('should do nothing for non-chrome UAs', async () => {
      const ua = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.14; rv:70.0) ' +
        'Gecko/20100101 Firefox/70.0';
      const {tweakedUA} = await emulation.matchHostUAVersion(session, ua);
      expect(tweakedUA).toEqual(ua);
    });
  });
});
