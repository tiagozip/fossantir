self.foundryContourAppJsonpFunction = self.foundryContourAppJsonpFunction || [];
self.foundryContourAppJsonpFunction.push([
	["84717"],
	{
		414469: function (module, exports, require) {
			require.r(exports);
			const React = require(222255);
			let renderRequire;
			self.foundryContourRenderPluginJsonpFunction.push([
				["84717-probe"],
				{},
				(runtime) => {
					renderRequire = runtime;
				},
			]);
			const Board = React.lazy(() =>
				Promise.all([renderRequire.e("6485"), renderRequire.e("8838")])
					.then(() => renderRequire(26750))
					.then((mod) => ({ default: mod.SavedExpressionBoard })),
			);
			const SavedExpressionBoard = (props) =>
				React.createElement(
					React.Suspense,
					{ fallback: null },
					React.createElement(Board, props),
				);
			require.d(exports, { SavedExpressionBoard: () => SavedExpressionBoard });
		},
	},
]);
