//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 프리팹과 태그의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneprefabchrome.test.mjs)
// - 1. 프리팹 만들기: 화면이 바이트까지 그대로이고, 되돌리기와 다시 하기에 파일까지 든다.
// - 2. 카드에서 끌어 놓기, 화면에서 눌러 고르기, 하이어라키의 한 줄, 빛 없이 보기.
// - 3. 고른 것으로 갈아 끼우면 놓은 자리가 모두 바뀌고, 자신을 품는 것은 막는다.
// - 4. 풀기와 완전히 풀기.
// - 5. 태그와 사용자 데이터.
// - 6. 저장해 다시 열기, 프리팹 파일만 놓아 갈아 끼우기, 없는 파일, 애셋 칸에 놓아 들이기.
// - 7. 여럿을 한꺼번에: 이름과 차례와 부모와 지우기가 엔진의 씬에도 그대로 옮겨진다.
// - 8. 나눠 읽기: 멀리 놓은 것도 모두 읽어 두고, 켜면 상자를 든 것에 맞추고, 풀면 칸이 빠진다. 읽지 못한 먼 구역은 알린다.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import {
	clickTreeRow, downloadSceneText, drag, dropFiles, execute, FOX_PATH, pressKeys, projectPoint, readCanvas, readCard, readData, readObject, readSelection, settle, startViewer, typeNumber, waitForData, waitForStatus,
} from "./sceneviewerpage.mjs";

const { openViewer, readErrors, close } = await startViewer();

//==============================================================================
// 문서와 엔진의 씬이 같은지. (물체의 이름과 차례, 재질의 이름, 놓은 물체마다의 값, 문서로 새로 지은 씬의 화면)
//==============================================================================
async function checkEngine(page, name) {
	await settle(page);
	const difference = await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const scene = sceneDocument.getScene();
		const data = sceneDocument.getData();
		const sort = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).filter((key) => key !== "editor").sort().map((key) => [key, sort(value[key])])) : value;
		const differenceList = [];
		const compare = (label, actual, expected) => {
			const [actualText, expectedText] = [actual, expected].map((value) => JSON.stringify(sort(value)));
			if (actualText !== expectedText) {
				differenceList.push(`${label}: ${actualText} / ${expectedText}`);
			}
		};
		compare("차례", scene.getObjectNameList(), data.objects.map((object) => object.name));
		compare("재질", scene.getMaterialNameList(), (data.materials ?? []).map((material) => material.name));
		data.objects.forEach((object) => {
			const { animation, ...settings } = scene.findObject(object.name).getSettings();
			const { animation: writtenAnimation, ...written } = object;
			compare(object.name, settings, written);
		});
		return differenceList.join("\n");
	});
	checkEqual(difference, "", name + ": 문서와 엔진의 씬이 같다");
}

function readRow(page, name) {
	return page.evaluate((objectName) => {
		const row = document.querySelector(`.treeRow[data-id="object:${objectName}"]`);
		return row !== null ? { isPrefab: row.classList.contains("isPrefab"), color: getComputedStyle(row.querySelector(".treeName")).color, isMissing: row.classList.contains("isMissing") } : null;
	}, name);
}

function readFileList(page) {
	return page.evaluate(() => window.sceneViewer.getDocument().getFilePathList());
}

function readToasts(page) {
	return page.evaluate(() => Array.from(document.querySelectorAll(".toast"), (element) => element.textContent).join("\n"));
}

function replaceData(page, data, selection = []) {
	return page.evaluate((nextData, nextSelection) => {
		window.sceneViewer.getDocument().change("add", nextData, { selection: nextSelection });
	}, data, selection);
}

async function typeText(page, selector, text) {
	const input = await page.waitForSelector(selector, { timeout: 60000 });
	await input.evaluate((element) => {
		element.scrollIntoView({ block: "center" });
		element.focus();
		element.select();
	});
	await page.keyboard.press("Backspace");
	await page.keyboard.type(text);
	await page.keyboard.press("Enter");
	await settle(page);
}

const TREE_OBJECT_LIST = [
	{ name: "tree", position: [2, 0, 1], rotation: [0, 0.3826834, 0, 0.9238795], scale: [1.2, 1.2, 1.2] },
	{ name: "trunk", parent: "tree", mesh: { type: "cylinder", height: 1.5 }, material: "bark", position: [0, 0.75, 0] },
	{ name: "crown", parent: "tree", mesh: { type: "sphere" }, material: "leaf", position: [0, 2, 0], tag: "cuttable" },
];

try {
	//==============================================================================
	// 1. 만들기.
	//==============================================================================
	const page = await openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await page.click(".startPanel .templateCard");
	await waitForData(page, (data) => data.name === undefined && data.objects.length === 0);
	const startData = await readData(page);
	const materials = [{ name: "bark", type: "lit", baseColorFactor: [0.35, 0.2, 0.1] }, { name: "leaf", type: "toon", tintColor: [0.2, 0.6, 0.2, 1], tintAmount: 1 }];
	await replaceData(page, { ...startData, materials: materials, objects: [{ name: "floor", mesh: { type: "plane", width: 20, depth: 20 }, material: "bark" }, ...TREE_OBJECT_LIST] }, ["object:tree"]);
	await execute(page, "frameAll");
	const plainImage = await readCanvas(page);
	const plainData = await readData(page);
	await execute(page, "createPrefab");
	const created = await readData(page);
	checkEqual(JSON.stringify(created.objects.map((object) => object.name)), '["floor","tree"]', "딸린 것은 프리팹 안으로 들어간다");
	const { name: placedName, ...placedRest } = created.objects[1];
	checkEqual(JSON.stringify(placedRest), JSON.stringify({ prefab: "tree.scene3d.json", position: [2, 0, 1], rotation: [0, 0.3826834, 0, 0.9238795], scale: [1.2, 1.2, 1.2] }), "놓은 물체에는 파일과 자리만 남는다");
	check((await readFileList(page)).includes("tree.scene3d.json"), "프리팹 파일이 생긴다");
	const prefabData = JSON.parse(await page.evaluate(() => new TextDecoder().decode(window.sceneViewer.getDocument().getFileBytes("tree.scene3d.json"))));
	checkEqual(JSON.stringify([prefabData.objects.map((object) => [object.name, object.parent ?? null]), prefabData.materials.map((material) => material.name)]), '[[["trunk",null],["crown",null]],["bark","leaf"]]', "빈 묶음은 빼고 딸린 것과 쓰는 재질만 담는다");
	await checkEngine(page, "프리팹 만들기");
	check(await readCanvas(page) === plainImage, "프리팹으로 만들어도 화면이 바이트까지 같다");
	check(await page.evaluate(() => window.sceneViewer.getDocument().isDirty()), "파일을 쓰지 않았으면 저장 안 함이다");
	await execute(page, "undo");
	checkEqual(JSON.stringify(await readData(page)), JSON.stringify(plainData), "되돌리면 앞의 문서");
	check(!(await readFileList(page)).includes("tree.scene3d.json"), "되돌리면 파일도 없어진다");
	await checkEngine(page, "되돌리기");
	check(await readCanvas(page) === plainImage, "되돌린 화면이 바이트까지 같다");
	await execute(page, "redo");
	check((await readFileList(page)).includes("tree.scene3d.json"), "다시 하면 파일도 돌아온다");
	await checkEngine(page, "다시 하기");
	check(await readCanvas(page) === plainImage, "다시 한 화면이 바이트까지 같다");

	//==============================================================================
	// 2. 놓기와 고르기.
	//==============================================================================
	const viewportCenter = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	});
	await page.waitForFunction(() => document.querySelector(".assetCard.isPrefab img") !== null, { timeout: 60000 });
	await drag(page, await readCard(page, "tree"), [viewportCenter[0] - 170, viewportCenter[1] + 60]);
	const second = await readObject(page, "tree 2");
	check(second !== undefined && second.prefab === "tree.scene3d.json", "카드를 끌어 놓는다: " + JSON.stringify(second));
	await checkEngine(page, "프리팹 놓기");
	const row = await readRow(page, "tree 2");
	const floorRow = await readRow(page, "floor");
	check(row.isPrefab && !floorRow.isPrefab && row.color !== floorRow.color, "하이어라키에서 프리팹은 색이 다르다: " + JSON.stringify([row, floorRow]));
	checkEqual(await page.evaluate(() => document.querySelectorAll('.treeRow[data-id^="object:"]').length), 3, "안의 물체는 줄로 보이지 않는다");
	await pressKeys(page, "Escape");
	await page.mouse.click(...await projectPoint(page, [second.position[0], second.position[1] + 2, second.position[2]]));
	await settle(page);
	checkEqual((await readSelection(page)).join(), "object:tree 2", "안의 도형을 누르면 놓은 물체가 골라진다");
	checkEqual(await page.evaluate(() => window.sceneViewer.getViewport().readStatistics().objectCount), 3, "보이는 물체의 수");
	const shadedImage = await readCanvas(page);
	await execute(page, "shading.unlit");
	const unlitImage = await readCanvas(page);
	check(unlitImage !== shadedImage, "빛 없이 보기가 프리팹에도 든다");
	await execute(page, "unpackPrefab");
	check(await readCanvas(page) === unlitImage, "빛 없이 보기의 프리팹은 푼 것과 화면이 같다");
	await execute(page, "undo");
	await execute(page, "shading.shaded");
	check(await readCanvas(page) === shadedImage, "다시 빛이 있는 화면이 바이트까지 같다");
	await execute(page, "shading.wireframe");
	await execute(page, "shading.shaded");

	//==============================================================================
	// 3. 갈아 끼우기와 고리.
	//==============================================================================
	const beforeReplace = await readData(page);
	await replaceData(page, { ...beforeReplace, objects: [...beforeReplace.objects, { name: "stone", mesh: { type: "box" }, material: "bark", position: [-3, 0.5, 2] }] }, ["object:stone"]);
	const beforeReplaceImage = await readCanvas(page);
	await execute(page, "replacePrefab", "tree.scene3d.json");
	checkEqual(JSON.stringify((await readData(page)).objects.map((object) => [object.name, object.prefab ?? null])), '[["floor",null],["tree","tree.scene3d.json"],["tree 2","tree.scene3d.json"],["stone","tree.scene3d.json"]]', "고른 것도 그 프리팹이 된다");
	checkEqual(await page.evaluate(() => window.sceneViewer.getDocument().getScene().findObject("tree 2").getPrefabObjectList().map((part) => part.getSettings().mesh.type).join()), "box", "놓은 자리가 모두 바뀐다");
	await checkEngine(page, "갈아 끼우기");
	await execute(page, "undo");
	checkEqual(await page.evaluate(() => window.sceneViewer.getDocument().getScene().findObject("tree 2").getPrefabObjectList().length), 2, "되돌리면 놓은 자리도 모두 돌아온다");
	check(await readCanvas(page) === beforeReplaceImage, "되돌린 화면이 바이트까지 같다");
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:tree", "object:stone"]));
	await execute(page, "replacePrefab", "tree.scene3d.json");
	check((await readToasts(page)).includes("cannot contain itself"), "자신을 품는 것은 막고 알린다");
	check((await readObject(page, "stone")).prefab === undefined, "막으면 문서는 그대로");

	// 여럿이면 묶어서 하나로, 프리팹 안에 프리팹이 든다.
	await execute(page, "createPrefab");
	const nested = await readObject(page, "prefab");
	check(nested !== undefined && nested.prefab === "prefab.scene3d.json", "여럿을 고르면 묶어서 만든다: " + JSON.stringify(nested));
	await checkEngine(page, "겹친 프리팹");
	check(await readCanvas(page) === beforeReplaceImage, "겹친 프리팹의 화면이 바이트까지 같다");

	//==============================================================================
	// 4. 풀기.
	//==============================================================================
	await execute(page, "unpackPrefab");
	const unpacked = await readData(page);
	checkEqual(JSON.stringify(unpacked.objects.map((object) => [object.name, object.parent ?? null, object.prefab ?? null])), '[["floor",null,null],["tree 2",null,"tree.scene3d.json"],["prefab",null,null],["tree","prefab","tree.scene3d.json"],["stone","prefab",null]]', "한 층만 푼다");
	checkEqual(unpacked.materials.length, materials.length, "같은 재질은 다시 쓴다");
	await checkEngine(page, "풀기");
	check(await readCanvas(page) === beforeReplaceImage, "푼 화면이 바이트까지 같다");
	await execute(page, "undo");
	await execute(page, "unpackPrefabCompletely");
	checkEqual(JSON.stringify((await readData(page)).objects.map((object) => [object.name, object.parent ?? null, object.prefab ?? null])), '[["floor",null,null],["tree 2",null,"tree.scene3d.json"],["prefab",null,null],["tree","prefab",null],["trunk","tree",null],["crown","tree",null],["stone","prefab",null]]', "안의 프리팹까지 모두 푼다");
	await checkEngine(page, "완전히 풀기");
	check(await readCanvas(page) === beforeReplaceImage, "완전히 푼 화면이 바이트까지 같다");

	//==============================================================================
	// 5. 태그와 사용자 데이터.
	//==============================================================================
	await clickTreeRow(page, "tree 2");
	await typeText(page, '.inspectorPanel .textField[aria-label="Tag"]', "spawn");
	checkEqual((await readObject(page, "tree 2")).tag, "spawn", "태그를 적는다");
	const clickButton = (text) => page.evaluate((buttonText) => {
		Array.from(document.querySelectorAll(".inspectorPanel button")).find((element) => element.textContent === buttonText).click();
	}, text);
	await clickButton("Add User Data");
	await settle(page);
	await typeText(page, '.dataRow[data-name="key"] .textField[aria-label="Key"]', "health");
	await typeText(page, '.dataRow[data-name="health"] .textField[aria-label="Value health"]', "30");
	await clickButton("Add User Data");
	await settle(page);
	await typeText(page, '.dataRow[data-name="key"] .textField[aria-label="Value key"]', "oak tree");
	checkEqual(JSON.stringify((await readObject(page, "tree 2")).userData), '{"health":30,"key":"oak tree"}', "숫자는 숫자로, 글은 글로 담는다");
	checkEqual(await page.evaluate(() => {
		const scene = window.sceneViewer.getDocument().getScene();
		return [scene.findObjectsByTag("spawn"), scene.findObjectsByUserData("health", 30)].map((list) => list.map((object) => object.getName()).join()).join("|");
	}), "tree 2|tree 2", "엔진에서 찾는다");
	await checkEngine(page, "태그와 사용자 데이터");
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:tree 2", "object:stone"]));
	await settle(page);
	checkEqual(await page.evaluate(() => document.querySelector('.inspectorPanel .textField[aria-label="Tag"]').placeholder), "mixed", "서로 다르면 혼합");
	await typeText(page, '.inspectorPanel .textField[aria-label="Tag"]', "prop");
	checkEqual([(await readObject(page, "tree 2")).tag, (await readObject(page, "stone")).tag].join(), "prop,prop", "여럿의 태그를 함께 적는다");
	await page.evaluate(() => {
		document.querySelector('.dataRow[data-name="health"] button').click();
		document.querySelector('.dataRow[data-name="key"] button').click();
	});
	await settle(page);
	check((await readObject(page, "tree 2")).userData === undefined || Object.keys((await readObject(page, "tree 2")).userData).length <= 1, "사용자 데이터를 지운다");
	await execute(page, "undo");
	await checkEngine(page, "사용자 데이터 되돌리기");
	await clickTreeRow(page, "stone");
	await execute(page, "createPrefab");
	const stone = await readObject(page, "stone");
	check(stone.prefab === "stone.scene3d.json" && stone.tag === undefined, "모양이 있는 것은 태그까지 파일에 든다: " + JSON.stringify(stone));
	await checkEngine(page, "도형 하나의 프리팹");

	//==============================================================================
	// 6. 저장해 다시 열기.
	//==============================================================================
	await page.evaluate(() => { window.downloadList.length = 0; });
	const cameraName = (await readData(page)).cameras[0].name;
	await execute(page, "lookThrough", cameraName);
	const savedImage = await readCanvas(page);
	const saved = await downloadSceneText(page);
	check(await page.evaluate(() => !window.sceneViewer.getDocument().isDirty()), "프리팹까지 내려받으면 깨끗하다");
	const fileList = await page.evaluate(() => Promise.all(window.downloadList.map(async (download) => [download.name, { text: await download.blob.text() }])));
	checkEqual(fileList.map(([name]) => name).sort().join(), [saved.name, "prefab.scene3d.json", "stone.scene3d.json", "tree.scene3d.json"].sort().join(), "만든 프리팹 파일을 씬과 함께 내려받는다");
	const freshPage = await openViewer("?lang=en");
	await waitForStatus(freshPage, "Ready");
	await dropFiles(freshPage, fileList);
	await waitForData(freshPage, (data) => data.objects.some((object) => object.name === "tree 2"));
	await waitForStatus(freshPage, "Ready");
	checkEqual((await downloadSceneText(freshPage)).text, saved.text, "씬 파일을 골라 연다 (프리팹으로 쓰이는 것이 아니라)");
	await checkEngine(freshPage, "다시 열기");
	check((await readFileList(freshPage)).includes("prefab.scene3d.json"), "씬이 쓰지 않는 프리팹도 애셋에 든다");
	await execute(freshPage, "lookThrough", cameraName);
	check(await readCanvas(freshPage) === savedImage, "다시 연 화면이 바이트까지 같다");

	// 파일만 놓아 갈아 끼우기.
	const treeText = JSON.parse(fileList.find(([name]) => name === "tree.scene3d.json")[1].text);
	treeText.objects.push({ name: "nest", parent: "crown", mesh: { type: "box", width: 0.3 }, material: "bark", position: [0, 0.6, 0] });
	await dropFiles(freshPage, [["tree.scene3d.json", { text: JSON.stringify(treeText) }]]);
	await freshPage.waitForFunction(() => window.sceneViewer.getDocument().getScene().findObject("tree 2").getPrefabObjectList().length === 3, { timeout: 60000 });
	check(await freshPage.evaluate(() => window.sceneViewer.getDocument().getScene().findObject("tree 2/nest") !== null), "씬이 쓰는 프리팹 파일을 놓으면 놓은 자리가 바뀐다");
	await checkEngine(freshPage, "파일로 갈아 끼우기");

	// 없는 파일.
	const lonePage = await openViewer("?lang=en");
	await waitForStatus(lonePage, "Ready");
	const lampText = JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "lamp", model: "lamps/fox.glb", fit: { size: 1 } }] });
	const mapText = JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "lamp A", prefab: "lamp.scene3d.json" }, { name: "lamp B", prefab: "lamp.scene3d.json", position: [2, 0, 0] }] });
	await dropFiles(lonePage, [["map.scene3d.json", { text: mapText }]]);
	await waitForData(lonePage, (data) => data.objects.length === 2);
	check((await readRow(lonePage, "lamp A")).isMissing, "없는 프리팹은 경고로 보인다");
	await dropFiles(lonePage, [["lamp.scene3d.json", { text: lampText }]]);
	await lonePage.waitForFunction(() => window.sceneViewer.getDocument().getMissingFileList().join() === "lamps/fox.glb", { timeout: 60000 });
	check((await readRow(lonePage, "lamp A")).isMissing, "안의 모델이 없으면 아직 경고다");
	await dropFiles(lonePage, [["fox.glb", { path: FOX_PATH }]]);
	await lonePage.waitForFunction(() => window.sceneViewer.getDocument().getMissingFileList().length === 0, { timeout: 60000 });
	await settle(lonePage);
	checkEqual(await lonePage.evaluate(() => ["lamp A/lamp", "lamp B/lamp"].map((name) => window.sceneViewer.getDocument().getScene().findObject(name).getModel() !== null).join()), "true,true", "파일이 다 오면 제자리에 나타난다");
	check(!(await readRow(lonePage, "lamp A")).isMissing, "경고가 사라진다");
	await checkEngine(lonePage, "없던 파일 채우기");

	// 애셋 칸에 놓아 들이기.
	await execute(lonePage, "toggleViewMode");
	if (!await lonePage.evaluate(() => window.sceneViewer.isEditing())) {
		await execute(lonePage, "toggleViewMode");
	}
	const isPanelBelow = await lonePage.evaluate(() => document.elementFromPoint(innerWidth / 2, innerHeight - 60)?.closest(".assetPanel") !== null);
	check(isPanelBelow, "애셋 칸이 아래에 있다");
	const panelRatio = await lonePage.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [0.5, (innerHeight - 60 - rect.top) / rect.height];
	});
	await dropFiles(lonePage, [["bench.scene3d.json", { text: JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "seat", mesh: { type: "box" } }] }) }]], panelRatio);
	await lonePage.waitForFunction(() => window.sceneViewer.getDocument().getFilePathList().includes("bench.scene3d.json"), { timeout: 60000 });
	checkEqual((await readData(lonePage)).objects.length, 2, "애셋 칸에 놓은 씬 파일은 열지 않고 프리팹으로 들인다");
	await lonePage.waitForFunction(() => Array.from(document.querySelectorAll(".assetCard.isPrefab"), (element) => element.textContent).includes("bench"), { timeout: 60000 });

	//==============================================================================
	// 7. 여럿을 한꺼번에.
	//==============================================================================
	await freshPage.close();
	await lonePage.close();
	await page.bringToFront(); // 뒤에 있는 창은 그리지 않는다.
	await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const partList = Array.from({ length: 300 }, (_, index) => ({ name: "part " + index, parent: "holder", mesh: { type: "box" }, material: "bark", position: [index % 20 - 10, 0.5, Math.floor(index / 20) - 7] }));
		sceneDocument.change("add", { ...sceneDocument.getData(), objects: [{ name: "holder" }, ...partList] });
		sceneDocument.setSelection(partList.map((object) => "object:" + object.name));
	});
	await checkEngine(page, "여럿 더하고 빼기");
	const countPromises = () => page.evaluate(() => {
		const scene = window.sceneViewer.getDocument().getScene();
		const setObjectSettingsList = scene.setObjectSettingsList.bind(scene);
		window.settingsCallList = [];
		scene.setObjectSettingsList = (list) => {
			window.settingsCallList.push(list.length);
			return setObjectSettingsList(list);
		};
	});
	await countPromises();
	await typeNumber(page, "Position Y", "2");
	checkEqual(await page.evaluate(() => [...new Set(window.settingsCallList)].join()), "300", "여럿을 고치면 엔진에는 한 번에 옮긴다");
	await checkEngine(page, "여럿 고치기");
	await clickTreeRow(page, "part 3");
	await page.evaluate(() => { window.sceneViewer.getDocument().getScene().findObject("part 3").marked = true; });
	await pressKeys(page, "F2");
	await page.keyboard.type("renamed");
	await pressKeys(page, "Enter");
	check(await page.evaluate(() => window.sceneViewer.getDocument().getScene().findObject("renamed")?.marked === true), "이름을 바꿔도 엔진의 물체는 그대로다");
	await checkEngine(page, "이름 바꾸기");
	await execute(page, "undo");
	check(await page.evaluate(() => window.sceneViewer.getDocument().getScene().findObject("part 3")?.marked === true), "되돌려도 엔진의 물체는 그대로다");
	await checkEngine(page, "이름 되돌리기");
	await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const data = sceneDocument.getData();
		sceneDocument.change("reparent", { ...data, objects: [...data.objects].reverse() });
	});
	await checkEngine(page, "차례 바꾸기");
	await page.evaluate(() => {
		// 이름, 재질의 이름, 부모, 차례, 더하기와 지우기를 한 번에.
		const sceneDocument = window.sceneViewer.getDocument();
		const data = sceneDocument.getData();
		const objects = data.objects.filter((object) => object.name !== "holder").map((object, index) => {
			const { parent, ...rest } = object;
			return { ...rest, material: "wood", ...(index % 3 === 0 ? { parent: "root" } : {}) };
		});
		sceneDocument.change("add", { ...data, materials: data.materials.map((material) => material.name === "bark" ? { ...material, name: "wood" } : material), objects: [{ name: "root", position: [0, 1, 0] }, ...objects, { name: "last", parent: "part 3", mesh: { type: "sphere" }, material: "wood" }] });
	});
	await checkEngine(page, "한꺼번에 바꾸기");
	await execute(page, "undo");
	await checkEngine(page, "한꺼번에 되돌리기");

	// 8. 나눠 읽기.
	await replaceData(page, { ...(await readData(page)), objects: [{ name: "crate", mesh: { type: "box", width: 2, height: 4, depth: 6 }, position: [300, 2, 0] }] }, ["object:crate"]);
	await settle(page);
	await execute(page, "createPrefab");
	await waitForData(page, (data) => data.objects.length === 1 && data.objects[0].prefab !== undefined);
	await settle(page);
	const toggleStreaming = async () => {
		await page.evaluate(() => document.querySelector('[data-row="isStreamed"] input, [data-row="isStreamed"] button.toggle, [data-row="isStreamed"] [role="switch"]').click());
		await settle(page);
	};
	const sectionName = (await readData(page)).objects[0].name;
	await toggleStreaming();
	const streaming = (await readObject(page, sectionName)).streaming;
	checkEqual(JSON.stringify(streaming.size), "[2,4,6]", "켜면 상자가 든 것에 맞는다");
	const readSection = () => page.evaluate((name) => {
		const scene = window.sceneViewer.getDocument().getScene();
		return `${scene.isStreamingEnabled()} ${scene.findObject(name).isStreamedIn()} ${scene.findObject(name).getPrefabObjectList().length}`;
	}, sectionName);
	checkEqual(await readSection(), "false true 1", "도구에서는 먼 구역도 읽어 둔다");
	await checkEngine(page, "나눠 읽기 켜기");
	await typeNumber(page, "Unload Distance", "10");
	await settle(page);
	checkEqual((await readObject(page, sectionName)).streaming.unloadDistance, streaming.loadDistance, "내려놓는 거리는 읽는 거리보다 짧을 수 없다");
	await execute(page, "unpackPrefab");
	await settle(page);
	check((await readData(page)).objects.every((object) => object.streaming === undefined && object.prefab === undefined), "풀면 나눠 읽기 칸이 빠진다");
	await checkEngine(page, "나눠 읽기 풀기");
	const brokenPage = await openViewer("?lang=en", { isErrorExpected: true });
	await settle(brokenPage);
	await dropFiles(brokenPage, [
		["town.scene3d.json", { text: JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "floor", mesh: { type: "box" } }, { name: "far town", prefab: "tower.scene3d.json", position: [500, 0, 0], streaming: { loadDistance: 20 } }] }) }],
		["tower.scene3d.json", { text: JSON.stringify({ kind: "scene3d", version: 1, objects: [{ name: "tower", model: "tower.glb" }] }) }],
		["tower.glb", { text: "this is not a model" }],
	]);
	await waitForData(brokenPage, (data) => data.objects.some((object) => object.name === "far town"));
	await settle(brokenPage);
	check((await readToasts(brokenPage)).includes("could not be read: far town"), "읽지 못한 먼 구역을 알린다");
	checkEqual((await readData(brokenPage)).objects[1].prefab, "tower.scene3d.json", "읽지 못한 구역도 문서에는 그대로 남는다");
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}

finish("씬 에디터의 프리팹과 태그");
