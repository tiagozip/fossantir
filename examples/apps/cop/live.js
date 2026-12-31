export const followPicture = (load, busy, report, intervalMs = 3000) => {
	let loading = false;
	const refresh = async () => {
		if (loading || busy()) return;
		loading = true;
		try {
			await load();
		} catch (error) {
			report(error);
		} finally {
			loading = false;
		}
	};
	const timer = setInterval(refresh, intervalMs);
	void refresh();
	return () => clearInterval(timer);
};
