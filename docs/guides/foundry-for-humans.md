# foundry for humans

this guide is for someone who has never opened pltcorp Foundry. it explains what the product is for, the handful of ideas everything else is built on, and how the apps fit together. every example uses the demo ontology that fossantir seeds at boot, described in [demo-ontology.md](../data/demo-ontology.md). status claims come from [screen-coverage.md](../reference/screen-coverage.md), which is a source review from 2026-11-12 and not a browser test, so "partial" never means a screen is verified to work end to end.

## what Foundry is for

Foundry is a platform for getting an organization's data into one place, cleaning it up, describing it in business terms and then building analyses and small applications on top of it. a company typically syncs tables in from other systems, transforms them into tidy datasets, maps those datasets onto real-world things like customers or flights, and then gives people screens to look at and edit those things.

the client you see in fossantir is Foundry's own browser code, unmodified. every app lives under `/workspace/<route>`, and the server behind those routes is what fossantir reimplements. [recon.md](recon.md) covers how the client is built and [endpoints.json](../reference/endpoints.json) lists all 78 app routes and 178 backend endpoints.

## the data layer

### datasets

a dataset is a table stored as files plus a schema. in the demo, `orders` is a dataset with columns such as `order_id`, `customer_id`, `product_id`, `quantity` and `status`, and its rows are a csv file. the catalog service tracks the dataset, the metadata and schema-inference services describe its columns, and the data proxy serves its file contents. you can fetch the demo rows directly from `/foundry-data-proxy/api/dataproxy/datasets/ri.foundry.main.dataset.orders/views/master/data.csv`.

### branches

a dataset has branches, the same way a git repository does. the default branch in the demo is `master`. a branch lets someone change data or pipeline logic without touching what everyone else reads.

### transactions

data on a branch changes through transactions. a transaction is one recorded write to the dataset, and the dataset's current view is the result of its committed transactions. every demo dataset has one transaction on `master`, which you can see on the dataset detail page.

### Compass folders and projects

Compass is the file system. it holds projects and folders, and every resource lives somewhere in that tree: datasets, analyses, notepads, Workshop modules and so on. in the demo, the Demo Project has a `datasets` folder with flights and airports and a `Samples` folder with customers, products, orders and events.

## the Ontology

datasets are tables. the Ontology is the layer that says what the rows mean.

### object types and properties

an object type is a kind of real-world thing, backed by a dataset. each row becomes one object and each column becomes a property. the demo has six object types: customers, products, orders, events, flights and airports. a customer object has properties such as `name`, `email`, `country` and `segment`, and its primary key is `customer_id`. airports have `lat` and `lon`, which is what makes them useful on a map.

### link types

a link type is a relationship between two object types, defined by matching keys. the demo has four:

- a customer links to its orders through `customer_id`.
- a product links to its orders through `product_id`.
- a customer links to its events through `customer_id`.
- an airport links to its flights where the flight's `origin` equals the airport's `code`.

with these, you can start at one customer and walk to every order they placed, and from each order to the product.

### object sets

an object set is a query that describes a group of objects. it can be every object of a type, a filtered subset, a union of other sets, a fixed list of objects or a reference to a saved set. "orders with status shipped" and "flights out of a given airport" are both object sets. the client builds these as a tree and sends them to the object set service, which in fossantir resolves them against the seed data. most analysis apps pass object sets to each other.

### actions

an action type is a defined way to change objects, such as editing a property or creating a new object, with parameters and rules. users run actions from apps instead of editing datasets by hand, and Foundry keeps a log of each action. fossantir has dataset-backed action types and execution in `objects-writeback.ts`, described in [actions.md](../services/actions.md).

### functions

a function is user-written code registered in Foundry that apps can call, for example to compute a value from an object set or to back an action. the function registry makes functions discoverable and the function executor runs them. Logic, the AIP no-code function builder, produces functions too.

## how the apps relate

the apps fall into a few groups, and almost all of them read from the same two places.

- the data apps work on datasets: Compass, the dataset app, Pipeline Builder, code repositories, SQL Studio and Contour.
- the ontology apps work on objects: the Ontology manager, the object explorer, Quiver, Vertex, Map, object views and Workshop.
- the writing and app-building tools sit across both: Notepad, Slate and Workshop.
- AIP adds language-model features on top: agents, Analyst, Logic and assistants.

a typical flow is to sync raw data into datasets, transform them with Pipeline Builder or code, back object types with the cleaned datasets, add links and actions, and then build a Workshop app or a Quiver dashboard on those objects.

## the apps

each entry gives the route from `applicationRoutes` in [endpoints.json](../reference/endpoints.json) and a sentence on fossantir's status from [screen-coverage.md](../reference/screen-coverage.md).

### Compass, `/workspace/compass`

the file browser and the home screen for projects and folders. fossantir has real but partial handlers, and folder children, resource lookup and search read the shared resource tree.

### dataset app, `/workspace/dataset`

the preview, schema, branch and transaction view for one dataset. fossantir has real but partial handlers for datasets, branches, transactions, schemas, files and queries.

### SQL Studio, `/workspace/sql-studio`

a query editor for running SQL over datasets. fossantir has real but partial handlers that run queries on local datasets, and the complete studio workflow is unverified.

### Pipeline Builder, `/workspace/builder`

a no-code editor for building transforms from input datasets to output datasets as a graph. fossantir stores pipeline definitions and versions, but the Eddie executor and its websocket are missing, so pipelines do not run.

### code repositories, `/workspace/code`

the code-based way to write transforms, with repositories, branches and files. fossantir has repository, branch and file handlers, and executable transforms are not established.

### Ontology manager, `/workspace/ontology`

where object types, properties and link types are defined. fossantir has real but partial handlers for object and link definitions and object instances.

### object explorer, `/workspace/hubble`

the app that searches and browses objects; the left nav's Ontology entry serves this route in the demo. fossantir has real but partial handlers for explorations, layouts and object queries, and the six demo object types appear in its catalog.

### object views, `/workspace/object-view` and `/workspace/object-view-editor`

an object view is the profile page for a single object, such as one customer with their orders linked below. fossantir has object and layout handlers for both routes, and standalone rendering and editor saves are unverified.

### Contour, `/workspace/contour-app`

a point-and-click analysis tool over datasets, where each step filters, joins or charts the result of the previous one. fossantir has analysis handlers and dataset query support, and complete analysis coverage is unverified.

### Quiver, `/workspace/quiver`

an analysis and dashboard app over objects, where a dashboard is stored as an artifact. fossantir counts it as still-stub because its artifact store is empty with no way to write to it.

### Insight, `/workspace/insight`

an analysis app in the same family as Quiver and Contour. no Insight-specific backend mapping has been established, so fossantir lists it as unmapped, although a recent fix returns `objectTypeIds` and `resultScope` for its layout from the object set service.

### Vertex, `/workspace/vertex`

a graph app for laying out objects and the links between them, for example an airport connected to its flights. fossantir serves Vertex autosave configuration from `opus-server`, and graph editing and persistence are not established.

### Map, `/workspace/map`

the geospatial app, which draws objects with coordinates on a base map. the demo airports carry `lat` and `lon` for this. fossantir has map configuration, map templates and rendering definitions, and live rendering is unverified.

### Workshop, `/workspace/module`

the app builder. a Workshop module is a page made of widgets bound to object sets, actions and functions, for instance a table of orders with a button that runs an action to update status. fossantir can create and read modules under `/carbon-server/api`, and save, publish and drafts are incomplete.

### Notepad, `/workspace/notepad`

a rich text document editor that can embed Foundry content. fossantir stores notepads and comments and seeds one welcome notepad, but the websocket collaboration channel the editor uses for live edits is not covered.

### Slate, `/workspace/slate`

a low-level app builder where authors write HTML, CSS and JavaScript against Foundry data. the Slate editor is a separate app outside the captured bundles, and fossantir has in-memory create, read and update for Slate documents with full execution unverified.

### functions, `/workspace/functions`

the browser for registered functions. fossantir counts it as still-stub because the registry has no seeded functions and no way to add them.

### Logic, `/workspace/logic-app`

AIP's no-code function builder. fossantir stores logic definitions and versions, and the logic executor is missing.

### AIP Agent Studio, `/workspace/agent-studio-app`

where AIP agents are defined, versioned and chatted with. fossantir keeps agent definitions, versions and sessions in local state, and execution is limited.

### AIP Analyst, `/workspace/aip-analyst`

an AIP app for asking questions of data. fossantir stores analyses and their versions locally.

### other AIP routes

AI FDE at `/workspace/ai-fde` has real thread and settings handlers, but its own chunks are missing from the corpus so the screen does not render. AIP Autopilot at `/workspace/aip-autopilot` and the walkthroughs at `/workspace/walkthroughs` are unmapped. Evals at `/workspace/evals` has suite configuration, but execution returns 501.

### the remaining routes

the other routes cover administration, builds, models and integrations. [screen-coverage.md](../reference/screen-coverage.md) has one row for each of the 78 with its service files and gaps.

## the two kinds of maps

the word "map" means two unrelated things in this project.

### the Map app

`/workspace/map` is the geospatial app described above. it is a user-facing Foundry product backed by `opus-server` for configuration and templates and by the map rendering services for layers and symbols, documented in [opus-server.md](../services/opus-server.md) and [map-rendering-api.md](../services/map-rendering-api.md).

### webpack chunk maps

the second kind is internal to the client build. Foundry's client is bundled with rspack, which is webpack-compatible, and each app has its own runtime file. an app loads most of its code lazily in numbered chunks, and the runtime holds a table that turns a chunk id into a file name. in the bundles it looks like `r.u=e=>({109:"<sha>",...})[e]+".js"`, so chunk 109 resolves to a sha256 file name.

every file in the corpus is named by the sha256 of its own bytes and served from `/assets/content-addressable-storage/frontend/<sha>.<ext>`. the corpus classifier counts 183 runtime files, and those are the ones holding chunk maps. reading them is how the full chunk list was enumerated without running each app. [recon.md](recon.md) has the details.

## trying it

run `bun scripts/unpack-duckdb.ts` once, then `bun run server/index.ts`, and open `http://localhost:5173`. Compass shows the Demo Project, the dataset app shows schemas and the `master` branch, and the object explorer lists the six object types. [demo-ontology.md](../data/demo-ontology.md) has a click-through and curl commands.
