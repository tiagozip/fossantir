import { kvSet, pg } from "../db";
import { mediaItems, mediaSets } from "../services/mio";
import { branches, byRid, type Field, files, me, notifyTransactionCommit, type Resource, resources, schemas, scheduleFlush, transactions } from "./store";

const seededAt = "2026-11-05T14:30:00.000Z";
const projectRid = "ri.compass.main.folder.proj-demo";
const samplesRid = "ri.compass.main.folder.samples";

type SeedDataset = {
  name: string;
  description: string;
  fields: Field[];
  lines: string[];
  extraFiles?: Record<string, string>;
  later?: boolean;
};

const field = (name: string, type: Field["type"], nullable = false): Field => ({ name, type, nullable });

const cubeObj = [
  "o cube",
  "v -1 -1 -1",
  "v 1 -1 -1",
  "v 1 1 -1",
  "v -1 1 -1",
  "v -1 -1 1",
  "v 1 -1 1",
  "v 1 1 1",
  "v -1 1 1",
  "f 1 3 2",
  "f 1 4 3",
  "f 5 6 7",
  "f 5 7 8",
  "f 1 2 6",
  "f 1 6 5",
  "f 2 3 7",
  "f 2 7 6",
  "f 3 4 8",
  "f 3 8 7",
  "f 4 1 5",
  "f 4 5 8",
  "",
].join("\n");

const blockStepJson = (() => {
  const corners = [
    [0, 0, 0],
    [2, 0, 0],
    [2, 1, 0],
    [0, 1, 0],
    [0, 0, 1],
    [2, 0, 1],
    [2, 1, 1],
    [0, 1, 1],
  ];
  const quads = [
    [0, 3, 2, 1],
    [4, 5, 6, 7],
    [0, 1, 5, 4],
    [1, 2, 6, 5],
    [2, 3, 7, 6],
    [3, 0, 4, 7],
  ];
  const edgeId = (a: number, b: number) => `e${Math.min(a, b)}_${Math.max(a, b)}`;
  const edges = Object.fromEntries(
    quads.flatMap((quad) =>
      quad.map((a, i) => {
        const b = quad[(i + 1) % 4];
        const [x, y, z] = corners[Math.min(a, b)];
        const [u, v, w] = corners[Math.max(a, b)];
        return [edgeId(a, b), { points: [{ x, y, z }, { x: u, y: v, z: w }] }];
      }),
    ),
  );
  const color = { r: 0.6, g: 0.65, b: 0.7 };
  const faces = quads.map((quad) => ({
    color,
    vertices: quad.flatMap((corner) => corners[corner]),
    indices: [0, 1, 2, 0, 2, 3],
    edges: quad.map((a, i) => edgeId(a, quad[(i + 1) % 4])),
  }));
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  return JSON.stringify({
    unit: "meter",
    errors: [],
    nodes: [
      { id: "n0", parentId: null, name: "ASM1-assembly", shapeId: "", matrix: identity },
      { id: "n1", parentId: "n0", name: "BLK1-block", shapeId: "s1", matrix: identity },
      { id: "n2", parentId: "n0", name: "BLK2-block", shapeId: "s1", matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 2, 0, 1] },
    ],
    shapes: { s1: { volume: 2, color, faces } },
    edges,
  });
})();

const pyramidStl = [
  "solid pyramid",
  ...[
    [[0, 0, 2], [1, -1, 0], [1, 1, 0]],
    [[0, 0, 2], [1, 1, 0], [-1, 1, 0]],
    [[0, 0, 2], [-1, 1, 0], [-1, -1, 0]],
    [[0, 0, 2], [-1, -1, 0], [1, -1, 0]],
    [[1, -1, 0], [-1, -1, 0], [-1, 1, 0]],
    [[1, -1, 0], [-1, 1, 0], [1, 1, 0]],
  ].flatMap((facet) => [
    "facet normal 0 0 0",
    "outer loop",
    ...facet.map((vertex) => `vertex ${vertex.join(" ")}`),
    "endloop",
    "endfacet",
  ]),
  "endsolid pyramid",
  "",
].join("\n");

const sketchDxf = [
  "0", "SECTION", "2", "ENTITIES",
  "0", "LINE", "8", "0", "10", "0.0", "20", "0.0", "30", "0.0", "11", "10.0", "21", "10.0", "31", "0.0",
  "0", "LINE", "8", "0", "10", "10.0", "20", "0.0", "30", "0.0", "11", "10.0", "21", "10.0", "31", "0.0",
  "0", "ENDSEC", "0", "EOF", "",
].join("\n");

const cadMediaSetRid = "ri.mio.main.media-set.vulcan-cad";
const mediaItemRid = (name: string) => `ri.mio.main.media-item.vulcan-${name}`;

type BinaryModel = { name: string; path: string; mimeType: string; base64: string };
const binaryModels: BinaryModel[] = [
  {
    name: "widget",
    path: "widget.glb",
    mimeType: "model/gltf-binary",
    base64:
      "Z2xURgIAAADEAQAAhAEAAEpTT057ImFzc2V0IjogeyJ2ZXJzaW9uIjogIjIuMCJ9LCAic2NlbmUiOiAwLCAic2NlbmVzIjogW3sibm9kZXMiOiBbMF19XSwgIm5vZGVzIjogW3sibWVzaCI6IDB9XSwgIm1lc2hlcyI6IFt7InByaW1pdGl2ZXMiOiBbeyJhdHRyaWJ1dGVzIjogeyJQT1NJVElPTiI6IDB9LCAibW9kZSI6IDR9XX1dLCAiYWNjZXNzb3JzIjogW3siYnVmZmVyVmlldyI6IDAsICJjb21wb25lbnRUeXBlIjogNTEyNiwgImNvdW50IjogMywgInR5cGUiOiAiVkVDMyIsICJtaW4iOiBbMCwgMCwgMF0sICJtYXgiOiBbMSwgMSwgMF19XSwgImJ1ZmZlclZpZXdzIjogW3siYnVmZmVyIjogMCwgImJ5dGVPZmZzZXQiOiAwLCAiYnl0ZUxlbmd0aCI6IDM2fV0sICJidWZmZXJzIjogW3siYnl0ZUxlbmd0aCI6IDM2fV19JAAAAEJJTgAAAAAAAAAAAAAAAAAAAIA/AAAAAAAAAAAAAAAAAACAPwAAAAA=",
  },
  {
    name: "bracket",
    path: "bracket.3mf",
    mimeType: "model/3mf",
    base64:
      "UEsDBBQAAAAIAE2udl0YJdOkxwAAAEQBAAATAAAAW0NvbnRlbnRfVHlwZXNdLnhtbIWQTWrDMBCF9z6F0DbYchMopdjOoklPkB5gkMc/RBoJaRzS22ectBQKpcvH++Z9MM3+6p26YMpzoFY/VbVWSDb0M42t/ji9ly963xXN6TNiVsJSbvXEHF+NyXZCD7kKEUmaISQPLDGNJoI9w4hmW9fPxgZiJC553dBdoZoDDrA4VserFA9zQpe1enugq63VEKObLbD05kL9L0/55ajk8s7kaY55I4A2fzh86NH9I/E/w7veAy0DWF6SvKOUvA58Kxpzf0pX3ABQSwMEFAAAAAgATa52XWPBjv21AAAABwEAAAsAAABfcmVscy8ucmVsc2WPzQrCQAyE732KJXeb1oKIdOtFBK9SH2DZpj/Y/WF3FX17oyBYvARCMt/M1PuHmcWdQpyclVDmBQiy2nWTHSRc2uNqC/smq880q8QvcZx8FKyxUcKYkt8hRj2SUTF3nixfeheMSryGAb3SVzUQrotig+GXAU0mFlTRqjBQkoDVAavOuI7m/DNBnDoJrOZs7dPTn7GZdHDR9SnXzry1yt56pdMtcAv2Lissyi8TkOvgok+TvQBQSwMEFAAAAAgATa52XVFaFksdAQAAgQIAABAAAAAzRC8zZG1vZGVsLm1vZGVshZFNbsMgEIX3PgViH0+wVamKcLLLBdocwMGThoqfCLDl9PQFEze1qiYbYIZvmDc8vhu1IgM6L61pKCvXlKARtpPmo6GH9/3qle62Bde2Q0V6I0NDtVRKagzoKInVG9UmFs3q8DYljG/oOYTLBsCLM+rWl1oKZ709hVJYDXWnW9OfWhF6F/uAsA6hWrMXWFd0WxDu0NveCfQxINweP1EEIruoj5JwvWDUkPQkNt5r9OfpRHgcJMhb3RzjSMaGxrmu0/qVVvgLsKdEBthTIgPsh+CwlMWDk/HL1F3mnCADm8qHqqFV3Oo0MTyiWKbqx1Sdqeofii061nfdS6Ec5p/mkD1JXsFvs/ixl6qbEBlQk4xl52Cib0B8Kzm4Lb4BUEsBAhQDFAAAAAgATa52XRgl06THAAAARAEAABMAAAAAAAAAAAAAAIABAAAAAFtDb250ZW50X1R5cGVzXS54bWxQSwECFAMUAAAACABNrnZdY8GO/bUAAAAHAQAACwAAAAAAAAAAAAAAgAH4AAAAX3JlbHMvLnJlbHNQSwECFAMUAAAACABNrnZdUVoWSx0BAACBAgAAEAAAAAAAAAAAAAAAgAHWAQAAM0QvM2Rtb2RlbC5tb2RlbFBLBQYAAAAAAwADALgAAAAhAwAAAAA=",
  },
  {
    name: "scan",
    path: "scan.las",
    mimeType: "application/vnd.las",
    base64:
      "TEFTRgAAAAAAAAAAAAAAAAAAAAAAAAAAAQJmb3NzYW50aXIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGZvc3NhbnRpcgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQDqB+MA4wAAAAAAAAAAFAAFAAAABQAAAAAAAAAAAAAAAAAAAAAAAAB7FK5H4XqEP3sUrkfheoQ/exSuR+F6hD8AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAkQAAAAAAAAAAAAAAAAAAAJEAAAAAAAAAAAAAAAAAAACRAAAAAAAAAAAAAAAAAAAAAAAAAAABkAAABAAAAAOgDAAAAAAAAAAAAAGQAAAEAAAAAAAAAAOgDAAAAAAAAZAAAAQAAAAAAAAAAAAAAAOgDAABkAAABAAAAAOgDAADoAwAA6AMAAGQAAAEAAAAA",
  },
];

const bytesFromBase64 = (base64: string) => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
};

const registerCadMediaSet = async () => {
  if (mediaSets.has(cadMediaSetRid)) return;
  const set = {
    mediaSetRid: cadMediaSetRid,
    defaultBranchName: "master",
    name: "vulcan_cad_media",
    mediaSchema: { type: "binary", binary: {} },
    transactionPolicy: { type: "nonTransactional", nonTransactional: {} },
    additionalAllowedInputSchemas: [],
    accessPatterns: {},
    pathPolicy: { type: "pathRequired", pathRequired: {} },
    mediaStoreConfig: { type: "native", native: {} },
    parentRid: samplesRid,
  };
  mediaSets.set(cadMediaSetRid, set);
  await kvSet("mio", cadMediaSetRid, set);
  if (!resources.some((x) => x.rid === cadMediaSetRid))
    resources.push({
      rid: cadMediaSetRid,
      name: set.name,
      type: "media-set",
      parent: samplesRid,
      createdBy: me.id,
      createdAt: seededAt,
      updatedAt: seededAt,
    });
};

const registerCadMediaItems = () => {
  const collection = mediaItems.get(cadMediaSetRid) ?? new Map();
  mediaItems.set(cadMediaSetRid, collection);
  for (const model of binaryModels) {
    const rid = mediaItemRid(model.name);
    if (collection.has(rid)) continue;
    collection.set(rid, {
      mediaItemRid: rid,
      path: model.path,
      mimeType: model.mimeType,
      createdAt: seededAt,
      createdBy: me.id,
      bytes: bytesFromBase64(model.base64),
    });
  }
};

export const registerVulcanMedia = async () => {
  await registerCadMediaSet();
  registerCadMediaItems();
  scheduleFlush();
};

export const cadFilesRid = "ri.foundry.main.dataset.cad_model_files";

const datasets: SeedDataset[] = [
  { name: "map_points", description: "Editable map points", later: true, fields: [field("id", "STRING"), field("name", "STRING"), field("geometry", "GEOPOINT")], lines: ["id,name,geometry"] },
  { name: "map_shapes", description: "Editable map lines and polygons", later: true, fields: [field("id", "STRING"), field("name", "STRING"), field("geometry", "GEOSHAPE")], lines: ["id,name,geometry"] },
  {
    name: "cad_model_files",
    description: "cad model files opened by vulcan through cad_models",
    fields: [field("path", "STRING")],
    lines: ["path", "cube.obj", "pyramid.stl", "sketch.dxf", "block.json"],
    later: true,
    extraFiles: { "cube.obj": cubeObj, "pyramid.stl": pyramidStl, "sketch.dxf": sketchDxf, "block.json": blockStepJson },
  },
  {
    name: "cad_models",
    description: "cad models with a vulcan media reference to a model file",
    later: true,
    fields: [
      field("model_id", "INTEGER"),
      field("name", "STRING"),
      field("model", "STRING"),
      field("up_axis", "STRING", true),
      field("model_unit", "STRING", true),
    ],
    lines: [
      "model_id,name,model,up_axis,model_unit",
      `1,Cube,${cadFilesRid}/cube.obj,Z,meter`,
      `2,Pyramid,${cadFilesRid}/pyramid.stl,Z,millimeter`,
      `3,Sketch,${cadFilesRid}/sketch.dxf,Z,millimeter`,
      `4,Widget,mediaset:${cadMediaSetRid}/${mediaItemRid("widget")},Y,meter`,
      `5,Bracket,mediaset:${cadMediaSetRid}/${mediaItemRid("bracket")},Z,millimeter`,
      `6,Scan,mediaset:${cadMediaSetRid}/${mediaItemRid("scan")},Z,meter`,
      `7,Block,${cadFilesRid}/block.json,Z,meter`,
    ],
  },
  {
    name: "vulcan_annotations",
    description: "vulcan part annotations saved from the viewer",
    later: true,
    fields: [
      field("annotation_id", "STRING"),
      field("annotation_title", "STRING", true),
      field("annotation_content", "STRING", true),
      field("part_instance_id", "STRING", true),
      field("annotation_attachment_x", "DOUBLE", true),
      field("annotation_attachment_y", "DOUBLE", true),
      field("annotation_attachment_z", "DOUBLE", true),
      field("annotation_sphere_size", "DOUBLE", true),
      field("annotation_intent", "STRING", true),
      field("annotation_timestamp", "TIMESTAMP", true),
      field("annotation_created_by", "STRING", true),
      field("cad_object", "STRING", true),
    ],
    lines: [
      "annotation_id,annotation_title,annotation_content,part_instance_id,annotation_attachment_x,annotation_attachment_y,annotation_attachment_z,annotation_sphere_size,annotation_intent,annotation_timestamp,annotation_created_by,cad_object",
    ],
  },
  {
    name: "vulcan_measurements",
    description: "vulcan point-to-point measurements saved from the viewer",
    later: true,
    fields: [
      field("measurement_id", "STRING"),
      field("measurement_points", "STRING", true),
      field("measurement_created_by", "STRING", true),
      field("measurement_timestamp", "TIMESTAMP", true),
    ],
    lines: [
      "measurement_id,measurement_points,measurement_created_by,measurement_timestamp",
    ],
  },
  {
    name: "vulcan_section_planes",
    description: "vulcan section planes saved from the viewer",
    later: true,
    fields: [
      field("section_plane_id", "STRING"),
      field("section_plane_position", "STRING", true),
      field("section_plane_quaternion", "STRING", true),
      field("section_plane_created_by", "STRING", true),
      field("section_plane_timestamp", "TIMESTAMP", true),
    ],
    lines: [
      "section_plane_id,section_plane_position,section_plane_quaternion,section_plane_created_by,section_plane_timestamp",
    ],
  },
  {
    name: "customers",
    description: "customer accounts with segment and signup date",
    fields: [
      field("customer_id", "INTEGER"),
      field("name", "STRING"),
      field("email", "STRING"),
      field("country", "STRING", true),
      field("segment", "STRING", true),
      field("signup_date", "STRING", true),
    ],
    lines: [
      "customer_id,name,email,country,segment,signup_date",
      "1,Maya Okafor,maya.okafor@example.com,NG,enterprise,2025-03-14",
      "2,Jonas Reinholt,jonas.r@example.com,DE,smb,2025-05-02",
      "3,Priya Raman,priya.raman@example.com,IN,consumer,2025-06-19",
      "4,Lucas Ferreira,lucas.f@example.com,BR,consumer,2025-07-08",
      "5,Hannah Lind,hannah.lind@example.com,SE,smb,2025-08-21",
      "6,Kenji Mori,kenji.mori@example.com,JP,enterprise,2025-09-30",
      "7,Sofia Duarte,sofia.duarte@example.com,PT,consumer,2025-10-11",
      "8,Tom Whitaker,tom.w@example.com,GB,consumer,2025-11-04",
      "9,Amara Diallo,amara.d@example.com,SN,smb,2025-12-15",
      "10,Elif Yildiz,elif.y@example.com,TR,consumer,2026-01-09",
      "11,Nora Kowalski,nora.k@example.com,PL,enterprise,2026-02-17",
      "12,Diego Santos,diego.s@example.com,MX,consumer,2026-03-03",
      "13,Ingrid Solberg,ingrid.s@example.com,NO,smb,2026-04-22",
      "14,Ravi Patel,ravi.p@example.com,CA,consumer,2026-06-05",
      "15,Chloe Martin,chloe.m@example.com,FR,consumer,2026-08-18",
    ],
  },
  {
    name: "products",
    description: "catalog of sellable products with list prices",
    fields: [
      field("product_id", "INTEGER"),
      field("sku", "STRING"),
      field("name", "STRING"),
      field("category", "STRING"),
      field("unit_price", "DOUBLE"),
    ],
    lines: [
      "product_id,sku,name,category,unit_price",
      "1,SKU-1001,Trail Backpack 30L,outdoor,89.00",
      "2,SKU-1002,Insulated Bottle 750ml,outdoor,24.50",
      "3,SKU-2001,Mechanical Keyboard,electronics,129.00",
      "4,SKU-2002,USB-C Dock,electronics,79.90",
      "5,SKU-2003,Webcam 1080p,electronics,59.00",
      "6,SKU-3001,Standing Desk Mat,office,39.00",
      "7,SKU-3002,Ergonomic Chair Cushion,office,45.00",
      "8,SKU-3003,Notebook A5 Dotted,office,9.50",
      "9,SKU-4001,Running Shoes,apparel,110.00",
      "10,SKU-4002,Merino Socks 3-pack,apparel,28.00",
      "11,SKU-4003,Rain Shell Jacket,apparel,175.00",
      "12,SKU-5001,Coffee Beans 1kg,grocery,21.00",
    ],
  },
  {
    name: "orders",
    description: "customer orders with line quantity, unit price and fulfilment status",
    fields: [
      field("order_id", "INTEGER"),
      field("customer_id", "INTEGER"),
      field("product_id", "INTEGER"),
      field("quantity", "INTEGER"),
      field("unit_price", "DOUBLE"),
      field("ordered_at", "TIMESTAMP"),
      field("status", "STRING"),
    ],
    lines: [
      "order_id,customer_id,product_id,quantity,unit_price,ordered_at,status",
      "1,1,3,1,129.00,2026-10-02T08:15:00Z,delivered",
      "2,2,9,1,110.00,2026-10-02T11:40:00Z,delivered",
      "3,3,12,3,21.00,2026-10-03T07:05:00Z,delivered",
      "4,4,1,1,89.00,2026-10-03T16:22:00Z,delivered",
      "5,5,4,2,79.90,2026-10-04T09:10:00Z,shipped",
      "6,1,8,4,9.50,2026-10-05T10:00:00Z,delivered",
      "7,6,11,1,175.00,2026-10-06T13:45:00Z,returned",
      "8,7,6,1,39.00,2026-10-07T08:30:00Z,delivered",
      "9,8,2,2,24.50,2026-10-07T12:00:00Z,delivered",
      "10,9,3,1,129.00,2026-10-08T15:20:00Z,cancelled",
      "11,10,10,2,28.00,2026-10-09T09:55:00Z,delivered",
      "12,11,5,1,59.00,2026-10-10T18:10:00Z,delivered",
      "13,12,9,1,110.00,2026-10-11T07:40:00Z,shipped",
      "14,13,7,2,45.00,2026-10-12T11:25:00Z,delivered",
      "15,14,12,2,21.00,2026-10-13T14:00:00Z,delivered",
      "16,15,4,1,79.90,2026-10-14T08:50:00Z,delivered",
      "17,2,1,1,89.00,2026-10-15T10:35:00Z,placed",
      "18,3,8,6,9.50,2026-10-16T17:05:00Z,delivered",
      "19,5,11,1,175.00,2026-10-18T12:30:00Z,shipped",
      "20,7,3,1,129.00,2026-10-19T09:15:00Z,placed",
      "21,10,6,1,39.00,2026-10-20T16:45:00Z,delivered",
      "22,12,12,1,21.00,2026-10-22T10:10:00Z,delivered",
      "23,14,10,3,28.00,2026-10-24T13:00:00Z,cancelled",
      "24,4,2,1,24.50,2026-10-26T08:05:00Z,placed",
    ],
  },
  {
    name: "events",
    description: "web analytics events, anonymous rows have an empty customer_id",
    fields: [
      field("event_id", "INTEGER"),
      field("customer_id", "INTEGER", true),
      field("event_type", "STRING"),
      field("occurred_at", "STRING"),
      field("duration_ms", "INTEGER", true),
      field("page", "STRING", true),
    ],
    lines: [
      "event_id,customer_id,event_type,occurred_at,duration_ms,page",
      "1,1,page_view,2026-10-30T09:00:00Z,4200,/catalog",
      "2,1,search,2026-10-30T09:01:10Z,850,/catalog",
      "3,2,page_view,2026-10-30T09:03:45Z,3100,/checkout",
      "4,,page_view,2026-10-30T09:04:02Z,1200,/home",
      "5,3,add_to_cart,2026-10-30T09:06:30Z,640,/product/3",
      "6,3,checkout_start,2026-10-30T09:08:00Z,2900,/checkout",
      "7,3,purchase,2026-10-30T09:11:24Z,1750,/checkout/complete",
      "8,,search,2026-10-30T09:12:47Z,720,/search",
      "9,4,page_view,2026-10-30T09:15:03Z,2600,/product/1",
      "10,5,add_to_cart,2026-10-30T09:18:19Z,510,/product/4",
      "11,6,page_view,2026-10-30T09:19:56Z,3900,/account",
      "12,6,logout,2026-10-30T09:21:00Z,120,/account",
      "13,7,search,2026-10-30T09:24:31Z,980,/search",
      "14,7,page_view,2026-10-30T09:25:10Z,2300,/product/6",
      "15,8,page_view,2026-10-30T09:27:44Z,1800,/home",
      "16,9,add_to_cart,2026-10-30T09:30:02Z,460,/product/2",
      "17,,page_view,2026-10-30T09:31:18Z,1500,/home",
      "18,10,search,2026-10-30T09:33:40Z,870,/search",
      "19,10,purchase,2026-10-30T09:36:09Z,2100,/checkout/complete",
      "20,11,page_view,2026-10-30T09:38:55Z,3400,/product/5",
      "21,12,add_to_cart,2026-10-30T09:41:12Z,530,/product/9",
      "22,13,checkout_start,2026-10-30T09:44:27Z,2750,/checkout",
      "23,14,page_view,2026-10-30T09:47:03Z,1950,/home",
      "24,15,search,2026-10-30T09:50:36Z,640,/search",
    ],
  },
  {
    name: "stores",
    description: "retail store locations with latitude and longitude, for map and heatmap boards",
    later: true,
    fields: [
      field("store_id", "INTEGER"),
      field("city", "STRING"),
      field("latitude", "DOUBLE"),
      field("longitude", "DOUBLE"),
      field("revenue", "DOUBLE"),
    ],
    lines: [
      "store_id,city,latitude,longitude,revenue",
      "1,Lisbon,38.7223,-9.1393,182000",
      "2,Lisbon,38.7369,-9.1427,94000",
      "3,Porto,41.1579,-8.6291,151000",
      "4,Madrid,40.4168,-3.7038,240000",
      "5,Paris,48.8566,2.3522,310000",
      "6,Paris,48.8606,2.3376,205000",
      "7,Berlin,52.52,13.405,198000",
      "8,London,51.5072,-0.1276,276000",
      "9,Denver,39.7392,-104.9903,133000",
      "10,New York,40.7128,-74.006,355000",
      "11,Tokyo,35.6762,139.6503,298000",
      "12,Sydney,-33.8688,151.2093,167000",
    ],
  },
];

const datasetRid = (name: string) => `ri.foundry.main.dataset.${name}`;

const filesOfSeed = (ds: SeedDataset) => {
  const transactionRid = `ri.foundry-catalog.main.transaction.${ds.name}-1`;
  const entries: [string, string][] = [
    ["data.csv", `${ds.lines.join("\n")}\n`],
    ...Object.entries(ds.extraFiles ?? {}),
  ];
  return entries.map(([path, content]) => ({
    path,
    datasetRid: datasetRid(ds.name),
    transactionRid,
    sizeBytes: Buffer.byteLength(content),
    content,
  }));
};

export const registerExtraSeed = (): string[] => {
  const fresh = !resources.some((x) => x.rid === samplesRid);
  if (fresh)
    resources.push({
      rid: samplesRid,
      name: "Samples",
      type: "compass-folder",
      parent: projectRid,
      createdBy: me.id,
      createdAt: seededAt,
      updatedAt: seededAt,
    });

  const added: string[] = [];
  for (const ds of datasets) {
    const rid = datasetRid(ds.name);
    if (!fresh && !ds.later) continue;
    if (resources.some((x) => x.rid === rid)) continue;
    const transactionRid = `ri.foundry-catalog.main.transaction.${ds.name}-1`;

    resources.push({
      rid,
      name: ds.name,
      type: "dataset",
      parent: samplesRid,
      createdBy: me.id,
      createdAt: seededAt,
      updatedAt: seededAt,
      description: ds.description,
    });
    branches.push({
      id: "master",
      rid: `ri.foundry-catalog.main.branch.${ds.name}-master`,
      datasetRid: rid,
      parentBranchId: null,
      createdAt: seededAt,
    });
    transactions.push({
      rid: transactionRid,
      datasetRid: rid,
      branchId: "master",
      status: "COMMITTED",
      type: "SNAPSHOT",
      startedAt: seededAt,
      closedAt: seededAt,
    });
    files.push(...filesOfSeed(ds));
    schemas.push({ datasetRid: rid, branchId: "master", fields: ds.fields });
    notifyTransactionCommit(rid);
    added.push(rid);
  }

  void registerVulcanMedia();
  return added;
};

export const extraSeedFiles = () => datasets.flatMap(filesOfSeed);

export const extraSeedStatus = () => {
  const folder = byRid(samplesRid);
  const children = resources.filter((x) => x.parent === samplesRid);
  return {
    loaded: Boolean(folder),
    folder: folder?.rid ?? null,
    datasets: children.map((x) => ({ rid: x.rid, name: x.name, description: x.description ?? null })),
  };
};

export const extraSeedFolderRid = samplesRid;
export const extraSeedMediaSetRid = cadMediaSetRid;
