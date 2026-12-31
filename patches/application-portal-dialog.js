function createApplicationPortalModule(ids) {
  return function (e, t, a) {
    a.d(t, { ApplicationPortal: () => le });
    const n = a(ids.blueprint);
    const o = a(ids.i18n);
    const i = a(ids.react);
    const _ = a(ids.mapLoadable);
    const E = a(ids.loadable);
    const v = a(ids.icons);
    const h = a(ids.asyncValue);
    const L = a(ids.serviceContext);
    const M = a(ids.apollo);
    const b = a(ids.telemetry);
    const k = a(ids.safeArg);
    const A = a(ids.config);
    const N = a(ids.workspaceService);
    const R = a(ids.classnames);
    const w = a.n(R);
    const T = a(ids.isEqual);
    const I = a(ids.isEmpty);
    const oF = a(ids.categoryState).q;
    const navItemMod = a(ids.navItem);
    const oV = navItemMod.i;
    const oI = navItemMod.p;
    const categorizeApps = a(ids.categorizeApps).i;
    const filterByCategory = a(ids.filterByCategory).S;
    const extractCategories = a(ids.extractCategories).f;
    const keyboardNav = a(ids.keyboardNav).M;
    const oH = a(ids.categorySidebar).H;
    const navItemsBuilder = a(ids.navItemsBuilder).n;
    const ok = a(ids.tagFilterDropdown).s;
    const oC = a(ids.resultSection).d;
    const C = a(ids.newFeatureCallout).J;
    const f = a(ids.canManagePromotions).$;
    const appListFrag = a(ids.appListFrag).g;
    const tagCatFrag = a(ids.tagCatFrag).S;
    const relevantCatFrag = a(ids.relevantCatFrag).u;
    const collectionsFrag = a(ids.collectionsFrag).L;
    const orgPermsFrag = a(ids.orgPermsFrag).Vo;
    const oQ = a(ids.promotedAppsCount).C;
    const nE = a(ids.headerId).u;

    const oA = {
      id: "5d00a737c525.searchPlaceholder",
      defaultMessage: "Search for applications…",
    };
    const oN = {
      id: "5d00a737c525.ariaSearchPlaceholder",
      defaultMessage:
        "You are currently in a modal application search area. To exit, click anywhere outside of the section.",
    };
    const oR = {
      id: "5d00a737c525.close",
      defaultMessage: "Close",
    };
    const ow = {
      id: "5d00a737c525.clearButton",
      defaultMessage: "Clear",
    };
    const oT = i.memo(function ({
      searchFilter: e,
      selectedTagRids: t,
      relevantTagCategories: a,
      onClose: l,
      onSearchFilterChange: r,
      setSelectedTagRids: s,
    }) {
      const c = i.useCallback((e) => r(e.target.value), [r]);
      const p = i.useCallback(() => {
        r("");
      }, [r]);
      const d =
        "" !== e
          ? i.createElement(n.Button, {
              className: "application-portal-dialog__action-button__3wj5e8",
              text: (0, o.R1)(ow),
              minimal: !0,
              onClick: p,
            })
          : void 0;
      return i.createElement(
        "div",
        { className: "application-portal-dialog__header__3wj5e8" },
        i.createElement(
          "div",
          { className: "application-portal-dialog__input__3wj5e8" },
          i.createElement(v.SearchIcon, { size: 20, color: n.Colors.GRAY1 }),
          i.createElement(n.InputGroup, {
            className: "application-portal-dialog__input-group__3wj5e8",
            size: "large",
            inputClassName: "application-portal-dialog__search-bar__3wj5e8",
            value: e,
            onChange: c,
            placeholder: (0, o.R1)(oA),
            autoComplete: "off",
            autoFocus: !0,
            rightElement: d,
            "aria-label": (0, o.R1)(oN),
          }),
          i.createElement(ok, {
            selectedTagRids: t,
            setSelectedTagRids: s,
            relevantTagCategories: a,
          }),
        ),
        i.createElement(n.Button, {
          className: "ztv-walkthrough-application-portal-close-button",
          minimal: !0,
          size: "small",
          icon: i.createElement(v.CrossIcon, { size: 20 }),
          "aria-label": (0, o.R1)(oR),
          onClick: l,
        }),
      );
    });

    const o3 =
      "7fac91f961fd8bcfefe356ba0d23f539b51bdc4028c54edc85323d06df3b0fb9";
    const o0 = {
      def: "query ApplicationPortalPermissionsQuery {\n  ...UserCanManagePromotionsForOrganizationsFragment\n}",
      dependencies: [orgPermsFrag],
      hash: o3,
    };
    const fn = {
      def: "fragment ApplicationPortalTagCategory on TagCategory {\n  ...TagCategoryDropdownFragment\n  _id\n}",
      dependencies: [tagCatFrag],
    };
    const o5 = {
      def: "query ApplicationPortalQuery {\n  promotedApplications {\n    ...ApplicationListPromotedApplication\n    _id\n  }\n  favoriteApplications: favorites(filter: {types: WORKSPACE_APPLICATION}) {\n    ... on WorkspaceApplication {\n      rid\n      _id\n    }\n  }\n  collections {\n    rid\n    _id\n  }\n  promotedApplications {\n    ...RelevantCategoriesForPromotedApp\n    ...GetCollectionsFragment\n    promotedResource {\n      tags {\n        categoryV2 {\n          ...ApplicationPortalTagCategory\n          _id\n        }\n        _id\n      }\n      _id\n    }\n    _id\n  }\n}",
      dependencies: [appListFrag, relevantCatFrag, collectionsFrag, fn],
      hash: o3,
    };

    const o6 = {
      id: "a4ce841f4a2c.addButton",
      defaultMessage: "Add",
    };
    const o7 = {
      navigationItem: {
        type: "event",
        name: "sidebar.navigationItem",
        prefix: "foundry.workspace.apps-portal",
        allowedArgNames: new Set(["selectedNavItem"]),
      },
    };
    const o8 = {
      filteredResults: {
        type: "event",
        name: "search.filteredResults",
        prefix: "foundry.workspace.apps-portal",
        allowedArgNames: new Set([
          "platformResults",
          "promotedResults",
          "isFiltered",
          "platformAppsHidden",
          "searchFilter",
        ]),
      },
    };
    const o9 = "dialog-";

    const le = i.memo(function ({
      isOpen: e,
      onClose: t,
      defaultNavItemOverride: a,
    }) {
      const [l, r] = i.useState("");
      const [s, c] = i.useState(void 0);
      const [p, d] = i.useState(oF.allAppsCategory());
      const [m, u] = i.useState(new Set());
      const g = i.useRef(null);
      const R =
        ((a?.type === "promotedAppsNavItem" ||
          a?.type === "promotedAppsCollectionNavItem") &&
          a.hidePlatformApps) ??
        !1;
      const [V] = (0, M.useAsyncQuery)(o5, { variables: {} });
      const {
        platformApps: S,
        collectionsWithPromotedApps: Z,
        appSearchResults: H,
      } = i.useMemo(
        () =>
          categorizeApps(
            l,
            R,
            (0, _.K)(V, ({ promotedApplications: e }) => e),
            (0, _.K)(V, ({ collections: e }) => e.map((e) => e.rid)),
            m,
          ),
        [V, l, R, m],
      );
      const {
        platformAppsFromSelectedCategory: F,
        promotedAppsFromSelectedCategory: x,
        appSearchResultsFromSelectedCategory: D,
      } = i.useMemo(() => filterByCategory(S, Z, H, p), [S, Z, H, p]);
      const O = extractCategories(
        (0, _.K)(V, ({ promotedApplications: e }) => e),
      );
      const z = i.useMemo(
        () =>
          (0, _.K)(V, (e) =>
            e.favoriteApplications
              .filter((0, M.createTypeGuard)("WorkspaceApplication"))
              .map((e) => e.rid),
          ),
        [V],
      );
      const [U] = (0, M.useAsyncQuery)(o0, { variables: {} });
      const $ = (0, E.DK)(U) && f(U.value);
      const [B] = (0, h.v)(
        () =>
          (0, L.f)()
            .fetchClient(N.A, "workspaceApi")
            .getLifecycleStatusByApplication((0, A.Ci)())
            .then((e) => e.lifecycleStatusByApplication),
        [],
      );
      const j = i.useCallback((e, t = "smooth") => {
        if (e.type === oI.PlatformAppsCategoryNavItem) {
          document
            .getElementById(`${o9}${nE("platform", e.categoryId)}`)
            ?.scrollIntoView({ behavior: t });
        } else if (e.type === oI.PromotedAppsCollectionNavItem) {
          document
            .getElementById(`${o9}${nE("promoted", e.title)}`)
            ?.scrollIntoView({ behavior: t });
        } else if (e.type === oI.AllResultsNavItem) {
          g.current?.scrollTo({ top: 0, behavior: t });
        }
      }, []);
      const K = i.useCallback((e) => {
        (0, b.K)(o7.navigationItem, { selectedNavItem: (0, k.Tw)(e.type) });
        if (oV.isAllResultsNavItem(e)) {
          d(oF.allAppsCategory());
        } else if (oV.isPlatformAppsCategoryNavigationItem(e)) {
          d(oF.platformCategory({ categoryId: e.categoryId }));
        } else if (oV.isPromotedAppsCollectionNavItem(e)) {
          d(oF.promotedCategory({ collectionRid: e.rid }));
        }
      }, []);
      const G = i.useCallback(() => {
        u(new Set());
        r("");
        d(oF.allAppsCategory());
        c(void 0);
        t();
      }, [t]);
      const q = keyboardNav(D, s, c, G, o9);
      const X = (0, n.usePrevious)(Z.status);
      const W = (0, n.usePrevious)(a);
      i.useEffect(() => {
        if (null != a && (!(0, T.Z)(W, a) || X !== Z.status)) {
          if (a.type === oI.PromotedAppsNavItem && (0, E.DK)(Z)) {
            const e = Z.value[0];
            if (null != e) {
              j({ ...e, type: oI.PromotedAppsCollectionNavItem }, "instant");
            }
          } else {
            j(a, "instant");
          }
        }
      }, [X, Z, W, a, j]);
      i.useEffect(() => {
        const o = oQ(Z);
        if ((0, E.DK)(o)) {
          (0, b.K)(o8.filteredResults, {
            platformResults: (0, k.Tw)(
              S.uncategorizedApplications.length +
                Object.values(S.categorizedApplications).reduce(
                  (e, t) => e + t.applications.length,
                  0,
                ),
            ),
            promotedResults: (0, k.Tw)(o.value),
            isFiltered: (0, k.Tw)(!(0, I.Z)(l)),
            platformAppsHidden: (0, k.Tw)(R || !1),
            searchFilter: (0, k.K4)(l),
          });
        }
      }, [l, S, Z, R]);
      const Q = i.useCallback(
        () =>
          $
            ? i.createElement(
                C,
                null,
                i.createElement(n.AnchorButton, {
                  href: "/workspace/apps?isPromoting=true",
                  target: "_blank",
                  variant: "minimal",
                  intent: n.Intent.PRIMARY,
                  className: "application-portal-dialog__add-button__1d3zmg1",
                  text: (0, o.R1)(o6),
                  size: "small",
                  icon: i.createElement(v.EndorsedIcon, null),
                }),
              )
            : null,
        [$],
      );
      const Y = i.useMemo(
        () => navItemsBuilder(S, Z, Q, p),
        [Z, S, Q, p],
      );
      return i.createElement(
        n.Overlay2,
        {
          isOpen: e,
          className: "application-portal-dialog__modal-apps-overlay__1d3zmg1",
          onClose: G,
          canEscapeKeyClose: !0,
        },
        i.createElement(
          "div",
          {
            role: "dialog",
            "aria-modal": !0,
            className: w()(
              n.Classes.DARK,
              "application-portal-dialog__modal-apps__1d3zmg1",
            ),
            onKeyDown: q,
          },
          i.createElement(
            "div",
            {
              className: "application-portal-dialog__dialog-header__1d3zmg1",
            },
            i.createElement(oT, {
              searchFilter: l,
              onSearchFilterChange: r,
              selectedTagRids: m,
              setSelectedTagRids: u,
              relevantTagCategories: O,
              onClose: G,
            }),
          ),
          i.createElement(
            "div",
            { className: "application-portal-dialog__apps-content__1d3zmg1" },
            i.createElement(
              "div",
              { className: "application-portal-dialog__left-side__1d3zmg1" },
              i.createElement(oH, { onItemClick: K, navigationItems: Y }),
            ),
            i.createElement(
              "div",
              { className: "application-portal-dialog__right-side__1d3zmg1" },
              i.createElement(oC, {
                appSearchResults: D,
                platformApps: F,
                promotedApps: x,
                selectedApplication: s,
                setSelectedApplication: c,
                favoritePlatformAppRids: z,
                lifecycleStatusByApplication: B,
                listRef: g,
                canUserPromote: $,
                headerIdPrefix: o9,
                onClose: G,
              }),
            ),
          ),
        ),
      );
    });
  };
}

const d554Ids = {
  blueprint: 102227,
  i18n: 995908,
  react: 222255,
  mapLoadable: 839483,
  loadable: 713646,
  icons: 961093,
  asyncValue: 642176,
  serviceContext: 31733,
  apollo: 539552,
  telemetry: 942251,
  safeArg: 93239,
  config: 467740,
  workspaceService: 145103,
  classnames: 315015,
  isEqual: 188155,
  isEmpty: 205775,
  categoryState: 126053,
  navItem: 502519,
  categorizeApps: 471307,
  filterByCategory: 313182,
  extractCategories: 791429,
  keyboardNav: 848777,
  categorySidebar: 593703,
  navItemsBuilder: 872486,
  tagFilterDropdown: 874406,
  resultSection: 1600,
  newFeatureCallout: 922390,
  canManagePromotions: 417495,
  appListFrag: 374749,
  tagCatFrag: 470647,
  relevantCatFrag: 391575,
  collectionsFrag: 446809,
  orgPermsFrag: 781606,
  promotedAppsCount: 57701,
  headerId: 608526,
};

const b7e4Ids = {
  blueprint: 544219,
  i18n: 230003,
  react: 172458,
  mapLoadable: 660664,
  loadable: 576748,
  icons: 992358,
  asyncValue: 567563,
  serviceContext: 815761,
  apollo: 264943,
  telemetry: 998641,
  safeArg: 314091,
  config: 243451,
  workspaceService: 158589,
  classnames: 451910,
  isEqual: 141326,
  isEmpty: 212786,
  categoryState: 564979,
  navItem: 720984,
  categorizeApps: 559027,
  filterByCategory: 456106,
  extractCategories: 405538,
  keyboardNav: 10665,
  categorySidebar: 557143,
  navItemsBuilder: 538372,
  tagFilterDropdown: 306453,
  resultSection: 689407,
  newFeatureCallout: 626698,
  canManagePromotions: 625496,
  appListFrag: 315365,
  tagCatFrag: 552245,
  relevantCatFrag: 179971,
  collectionsFrag: 418826,
  orgPermsFrag: 980265,
  promotedAppsCount: 757006,
  headerId: 3116,
};

(self.webpackChunk_foundry_application_portal_app =
  self.webpackChunk_foundry_application_portal_app || []).push([
  [7410],
  {
    814705: createApplicationPortalModule(d554Ids),
    4609: createApplicationPortalModule(b7e4Ids),
  },
]);
