/* 固定入口與直接版本網址分離；只接受資料檔所列的相對路徑。 */
(function () {
  "use strict";

  const config = window.SlowlyBookData.reader_versions;
  const version = config.versions.find(item => item.id === config.default_version);
  if (version && /^reader\/[a-z0-9_-]+\/index\.html$/i.test(version.page)) {
    window.location.replace(new URL("../" + version.page, window.location.href));
  }
})();
