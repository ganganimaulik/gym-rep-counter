const { withAppDelegate, withInfoPlist } = require('expo/config-plugins')

// iOS 27 traps at launch (_UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption) in any app
// built with the iOS 27 SDK that hasn't adopted the UIScene life cycle, and Expo SDK 54's template
// still creates its window in the app delegate. This is a cut-down port of expo@58's
// ExpoAppSceneDelegate: drop the plugin when upgrading to SDK 58+, which ships one.

// The window setup the SDK 54 template puts in application(_:didFinishLaunchingWithOptions:).
const APP_DELEGATE_WINDOW_SETUP =
  /\n#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([^)]*\)\n#endif\n/

const SCENE_DELEGATE = `
// Added by plugins/withSceneLifecycle.js: UIKit creates the window through a scene on iOS 27.
class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate? {
    UIApplication.shared.delegate as? AppDelegate
  }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene, let appDelegate = appDelegate else {
      return
    }

    let window = UIWindow(windowScene: windowScene)
    if let rootViewController = appDelegate.window?.rootViewController {
      // UIKit can discard a background scene while the process lives on (the rest timer keeps it
      // alive with audio). Move the running React root over instead of starting a second one.
      appDelegate.window?.rootViewController = nil
      window.rootViewController = rootViewController
      window.makeKeyAndVisible()
    } else {
      // A URL that cold-starts the app arrives here rather than in the launch options that
      // Linking.getInitialURL() reads, so rebuild them (the .url accessor is deprecated).
      var launchOptions: [UIApplication.LaunchOptionsKey: Any]?
      if let url = connectionOptions.urlContexts.first?.url {
        launchOptions = [UIApplication.LaunchOptionsKey(rawValue: "UIApplicationLaunchOptionsURLKey"): url]
      }
      appDelegate.reactNativeFactory?.startReactNative(
        withModuleName: "main",
        in: window,
        launchOptions: launchOptions)
    }
    self.window = window
    // expo-system-ui reads UIApplication.shared.delegate?.window.
    appDelegate.window = window

    self.scene(scene, openURLContexts: connectionOptions.urlContexts)
    connectionOptions.userActivities.forEach { self.scene(scene, continue: $0) }
  }

  // Under scenes UIKit stops calling the app delegate's URL, user-activity and life-cycle methods.
  // Route them back through it: AppDelegate hands URLs to RCTLinkingManager, and ExpoAppDelegate
  // fans every event out to its subscribers (Google Sign-In handles its redirect URL).
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
      if let sourceApplication = context.options.sourceApplication {
        options[.sourceApplication] = sourceApplication
      }
      if let annotation = context.options.annotation {
        options[.annotation] = annotation
      }
      _ = appDelegate?.application(UIApplication.shared, open: context.url, options: options)
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate?.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate?.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate?.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate?.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate?.applicationDidEnterBackground(UIApplication.shared)
  }
}
`

module.exports = function withSceneLifecycle(config) {
  config = withInfoPlist(config, (config) => {
    config.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          {
            UISceneConfigurationName: 'Default Configuration',
            UISceneDelegateClassName: '$(PRODUCT_MODULE_NAME).SceneDelegate',
          },
        ],
      },
    }
    return config
  })

  return withAppDelegate(config, (config) => {
    const { contents, language } = config.modResults
    // A non-clean prebuild reruns mods over the already-patched file.
    if (contents.includes('class SceneDelegate')) {
      return config
    }
    // Fail the prebuild rather than ship a build that traps at launch.
    if (language !== 'swift' || !APP_DELEGATE_WINDOW_SETUP.test(contents)) {
      throw new Error(
        'withSceneLifecycle: AppDelegate.swift no longer matches the Expo SDK 54 template. ' +
          'Move its window setup into the SceneDelegate by hand, or drop this plugin on SDK 58+.',
      )
    }
    config.modResults.contents =
      contents.replace(APP_DELEGATE_WINDOW_SETUP, '') + SCENE_DELEGATE
    return config
  })
}
