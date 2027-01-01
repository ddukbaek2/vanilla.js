//==============================================================================
// 라이트맵을 구운 씬에서 프리팹을 묶고 푸는 시험. (node tests/graphics3d/sceneprefablightmap.test.mjs)
// - 1. 묶으면 놓은 물체의 lightmapNames 가 구울 때의 이름을 쥔다. (안의 프리팹의 것까지)
// - 2. 풀면 구울 때의 이름이 그대로 돌아온다.
// - 3. 라이트맵이 없는 씬에는 적지 않는다.
// - 4. 안의 물체와 놓은 물체에 모두 적은 굽는 설정은 풀 때 안의 것이 남고, null 을 적은 칸은 적지 않은 것과 같다.
//==============================================================================
import { readPrefabBytes, readSceneText, SceneLayout } from "../../tools/sceneviewer/scenedata.js";
import { createPrefab, unpackPrefab } from "../../tools/sceneviewer/prefabedits.js";
import { readPartLightmapName } from "../../src/graphics3d/scene3ddocument.js";
import { checkEqual, finish } from "../testcheck.mjs";

const fileTable = new Map();

function pack(data, rootName) {
	const layout = new SceneLayout();
	layout.setData(data);
	const path = rootName + ".scene3d.json";
	const created = createPrefab(data, layout, rootName, path);
	fileTable.set(path, new TextEncoder().encode(created.text));
	return created.data;
}

function unpack(data, name) {
	const path = data.objects.find((object) => object.name === name).prefab;
	return unpackPrefab(data, name, readPrefabBytes(fileTable.get(path), path));
}

function readBakedNames(data) {
	return data.objects.map((object) => `${object.name}=${object.lightmapName ?? ""}${object.lightmapNames !== undefined ? JSON.stringify(object.lightmapNames) : ""}`).join(" ");
}

const objects = [{ name: "frame", mesh: { type: "box" } }, { name: "lamp", parent: "frame", lightmapName: "old lamp", mesh: { type: "sphere", radius: 0.5 } }, { name: "empty", parent: "frame" }];
const data = { kind: "scene3d", version: 1, lightmap: "baked/lightmap.json", objects: objects };

const lampPacked = pack(data, "lamp");
checkEqual(readBakedNames(lampPacked), 'frame= lamp={"lamp":"old lamp"} empty=', "안의 물체를 묶기");
const framePacked = pack(lampPacked, "frame");
checkEqual(readBakedNames(framePacked), 'frame={"frame":"frame","lamp":"lamp","lamp/lamp":"old lamp"}', "프리팹이 든 물체를 묶기");
const frameUnpacked = unpack(framePacked, "frame");
checkEqual(readBakedNames(frameUnpacked), 'frame=frame lamp=lamp{"lamp":"old lamp"} empty=', "바깥 것만 풀기");
checkEqual(readBakedNames(unpack(frameUnpacked, "lamp")), "frame=frame lamp=old lamp empty=", "안의 것까지 풀기");

const plain = { ...data };
delete plain.lightmap;
checkEqual(readBakedNames(pack(plain, "frame")), "frame=", "라이트맵이 없는 씬");
checkEqual(readPartLightmapName({ name: "room", lightmapNames: { "a/b": "x", a: "y" } }, "a/b/c"), "x/c", "더 긴 자리를 먼저 본다");
checkEqual(readPartLightmapName({ name: "room", lightmapNames: { a: "y" } }, "ab"), "room/ab", "이름의 앞부분만 같은 것은 다른 물체다");
checkEqual(readPartLightmapName({ name: "hall", lightmapName: "room" }, "a"), "room/a", "적지 않은 것");

const shelfData = pack({ kind: "scene3d", version: 1, objects: [{ name: "shelf", mesh: { type: "box" }, lightBaking: { lightmapScale: 4 } }] }, "shelf");
shelfData.objects[0] = { ...shelfData.objects[0], lightBaking: { isStatic: true, lightmapScale: 2 } };
checkEqual(JSON.stringify(unpack(shelfData, "shelf").objects[0].lightBaking), '{"isStatic":true,"lightmapScale":4}', "풀 때의 굽는 설정");
const nullData = readSceneText(JSON.stringify({ kind: "scene3d", version: 1, fog: null, objects: [{ name: "a", light: null, prefab: "b.scene3d.json", streaming: { size: null, loadDistance: 3 }, userData: { key: null, list: [null] } }] }));
checkEqual(JSON.stringify(nullData), '{"kind":"scene3d","version":1,"objects":[{"name":"a","prefab":"b.scene3d.json","streaming":{"loadDistance":3},"userData":{"key":null,"list":[null]}}]}', "null 을 적은 칸");

finish("라이트맵을 구운 씬의 프리팹");
