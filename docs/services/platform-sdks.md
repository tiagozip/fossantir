# Platform SDKs

The two `/ai-fde/api/platform-sdks/foundry-sdk/latest` operations report the platform SDK version supported by the local project. The service derives versions from the installed lockfile, filters by requested major and minimum minor version, and returns a not-found Conjure error when no compatible version exists.
