# Compass linked items

`/compass/api/linked-items/{rid}` GET returns the ordered linked-item array; POST accepts `{linkedItems:[{rid,type}]}` and replaces the matching rid's type or appends a new link. `POST /linked-items/unlink/{rid}` accepts `{unlinkedItems:[rid]}` and deletes matching links. `PUT /batch/linked-items/resources` accepts `{resourceRids:[rid]}` or a list of RIDs and returns a map from each requested rid to its links. The stateful batch test verifies both request forms, reverse links, and confirms that an unlink is reflected in the batch response. Links carry `attribution: {userId,time}` and are stored in the existing postgres KV store per owner rid. No captured linked-item bodies were present; shapes follow the client calls and existing Compass handlers.

The batch contract test dispatches through the router and checks both request shapes, including results after unlinking.
