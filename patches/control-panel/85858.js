(self.foundryControlPanelAppJsonpFunction = self.foundryControlPanelAppJsonpFunction || []).push([
	["85858"],
	{
		548509: (_module, exports, require) => {
			require.r(exports);
			const React = require(222255);
			const redux = require(372753);
			const bp = require(102227);
			const icons = require(961093);
			const intl = require(995908);
			const loadable = require(713646);
			const useAsync = require(642176).v;
			const useSel = require(25364).A;
			const createStore = require(297820).p;
			const setEnrollment = require(705519).j;
			const resetStore = require(815448).O;
			const loadWorkflowsAndUser = require(752466).F;
			const roleThunks = require(581785);
			const loadRoleGrants = require(414852).Eo;
			const AdminPermissions = require(158929).z;
			const RolesList = require(132494).R;
			const RoleDialog = require(680279).a;
			const DeleteRoleAlert = require(562453).R;
			const roleSelectors = require(968953);
			const workflowSelectors = require(12196);
			const expandWorkflows = require(196064).y;
			const hiddenWorkflows = require(875110).Sv;
			const extensionHelpers = require(93288);
			const useQueryChange = require(326646).f;
			const messages = require(918007);

			const editOperation = "control-panel:enrollment:edit-role-grants";
			const noAdminRoles = loadable.mn([]);
			const newRoleMessage = { id: "b2a04db6ec84.newRole", defaultMessage: "New role" };
			const enrollmentLabel = { id: "b6e036f0eab3.enrollment", defaultMessage: "Enrollment" };
			const lower = (value) => (value ?? "").toLocaleLowerCase();

			const useEnrollmentRoles = (extensions, query) => {
				const roles = redux.v9((state) => state.enrollmentRoles);
				const workflows = redux.v9((state) => state.workflows);
				return React.useMemo(() => {
					if (!loadable.DK(roles) || !loadable.DK(workflows)) return roles;
					const byId = new Map(roles.value.map((role) => [role.id, role]));
					const needle = lower(query);
					const shaped = roles.value
						.map((role) => ({
							...role,
							workflows: expandWorkflows(role, byId, workflows.value)
								.filter((workflow) => !hiddenWorkflows.includes(workflow.id))
								.filter((workflow) => extensionHelpers.Y2(workflow, extensions))
								.sort((a, b) => lower(a.name).localeCompare(lower(b.name))),
						}))
						.filter(
							(role) =>
								lower(role.displayName).includes(needle) ||
								lower(role.description).includes(needle) ||
								role.workflows.some((workflow) => lower(workflow.name).includes(needle)) ||
								extensionHelpers.WF(role, extensions).some((ext) => lower(ext.displayName).includes(needle)),
						);
					return loadable.mn(shaped);
				}, [roles, workflows, extensions, query]);
			};

			const EnrollmentRoles = ({ enrollment, extensions, reloadExtensions, loading, ready }) => {
				const dispatch = redux.I0();
				const query = redux.v9((state) => state.rolesQuery);
				const storeEnrollment = redux.v9((state) => state.enrollment);
				const userReady = redux.v9(
					(state) => loadable.DK(state.workflows) && loadable.DK(state.user.id) && loadable.DK(state.user.groupIds),
				);
				const roles = useEnrollmentRoles(extensions, query);
				const allRoles = redux.v9((state) => state.enrollmentRoles);
				const allWorkflows = useSel(workflowSelectors.e)("ENROLLMENT", extensions);
				const currentRole = useSel(roleSelectors.pO);
				const checkViewOnly = React.useCallback(
					async () => !(await extensionHelpers.m7(enrollment.rid, [editOperation])),
					[enrollment.rid],
				);
				const [viewOnly] = useAsync(checkViewOnly, [checkViewOnly]);
				const [dialogOpen, setDialogOpen] = React.useState(false);
				const [editing, setEditing] = React.useState();
				const [deleting, setDeleting] = React.useState();

				React.useEffect(() => {
					dispatch(resetStore({ organization: void 0 }));
					dispatch(setEnrollment(enrollment));
				}, [dispatch, enrollment]);

				React.useEffect(() => {
					if (storeEnrollment?.rid !== enrollment.rid) return;
					const run = async () => {
						loading();
						await Promise.allSettled([
							dispatch(loadWorkflowsAndUser()),
							dispatch(roleThunks.dt()),
							dispatch(loadRoleGrants(enrollment.rid)),
						]);
						ready();
					};
					run();
				}, [dispatch, enrollment.rid, storeEnrollment, loading, ready]);

				const onQueryChange = useQueryChange(roles, noAdminRoles, extensions);
				const roleIds = React.useMemo(() => (loadable.DK(roles) ? roles.value.map(({ id }) => id) : []), [roles]);
				const openNew = React.useCallback(() => {
					setEditing(void 0);
					setDialogOpen(true);
				}, []);
				const openEdit = React.useCallback((role) => {
					setEditing(role);
					setDialogOpen(true);
				}, []);
				const closeDialog = React.useCallback(() => {
					setDialogOpen(false);
					setEditing(void 0);
				}, []);
				const onSaveRole = React.useCallback(
					async (name, description, workflows) => {
						await dispatch(roleThunks.CT(name, description, workflows, enrollment.rid));
					},
					[dispatch, enrollment.rid],
				);
				const onUpdateSave = React.useCallback(
					async (role, state) => {
						await dispatch(roleThunks.MJ(role, state, enrollment.rid));
					},
					[dispatch, enrollment.rid],
				);
				const onDeleteRole = React.useCallback(
					async (role) => {
						await dispatch(roleThunks.Qr(role, enrollment.rid));
					},
					[dispatch, enrollment.rid],
				);
				const contextEntity = React.useMemo(
					() =>
						React.createElement(
							bp.FormGroup,
							{ label: intl.R1(enrollmentLabel) },
							React.createElement("div", null, enrollment.name ?? enrollment.rid),
						),
					[enrollment],
				);

				if (loadable.ef(allRoles))
					return React.createElement(bp.NonIdealState, {
						icon: React.createElement(icons.DisableIcon, { size: bp.NonIdealStateIconSize.STANDARD }),
						description: intl.R1(messages.Kn),
					});
				if (!loadable.DK(roles) || !loadable.DK(allRoles) || !loadable.DK(viewOnly) || !userReady)
					return React.createElement(bp.NonIdealState, { icon: React.createElement(bp.Spinner, null) });
				const isViewOnlyMode = viewOnly.value;
				return React.createElement(
					React.Fragment,
					null,
					React.createElement(
						AdminPermissions,
						{
							isEveryoneGrantSupported: false,
							isViewOnlyMode,
							filterActions: isViewOnlyMode
								? void 0
								: React.createElement(bp.Button, {
										icon: React.createElement(icons.PlusIcon, null),
										intent: "success",
										onClick: openNew,
										text: intl.R1(newRoleMessage),
									}),
							onQueryChange,
							roleIds,
							testId: "enrollment-permissions-page",
							reloadExtensions,
							currentRole,
						},
						React.createElement(RolesList, {
							extensions,
							isEveryoneGrantSupported: false,
							isViewOnlyMode,
							isWorkflowEnablementEditable: () => false,
							onDeleteRole: setDeleting,
							onEditRole: openEdit,
							roles: roles.value,
						}),
					),
					React.createElement(RoleDialog, {
						allRoles: allRoles.value,
						allWorkflows: loadable.DK(allWorkflows) ? allWorkflows.value : [],
						isOpen: dialogOpen,
						onClose: closeDialog,
						selectedRole: editing,
						contextEntity,
						onSaveRole,
						onUpdateSave,
					}),
					deleting &&
						React.createElement(DeleteRoleAlert, {
							isOpen: true,
							onClose: () => setDeleting(void 0),
							role: deleting,
							onDeleteRole,
						}),
				);
			};

			const EnrollmentPermissions = (props) =>
				React.createElement(redux.zt, { store: createStore(props.enrollment) }, React.createElement(EnrollmentRoles, props));

			require.d(exports, {
				EnrollmentPermissions: () => EnrollmentPermissions,
				EnrollmentPermissionsExtension: () => EnrollmentPermissions,
			});
		},
	},
]);
