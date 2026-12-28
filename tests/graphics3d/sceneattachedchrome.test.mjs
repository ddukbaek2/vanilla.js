//==============================================================================
// 씬 에디터 도구(tools/sceneviewer)의 빛과 카메라와 반사 프로브를 물체에 다는 일의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/graphics3d/sceneattachedchrome.test.mjs)
// - 1. 새 빛은 이름이 있는 물체다. 끌어서 부모를 바꿔도 비추는 자리는 그대로고, 부모를 옮기면 따라간다.
// - 2. 이름 없는 빛(light.pointLights)을 물체로 바꾸기, 이름 바꾸기, 끌어서 달기. 화면이 바이트까지 같다.
// - 3. 카메라와 반사 프로브를 끌어서 달고 떼기, 부모의 이름 바꾸기, 지우기와 되돌리기, 복제, 묶음 풀기, 카메라로 보며 돌기.
// - 4. 빛과 카메라가 달린 물체를 프리팹으로, 놓은 것마다 빛 하나.
//==============================================================================
import { check, checkEqual, finish } from "../testcheck.mjs";
import { downloadSceneText, drag, dropFiles, execute, pressKeys, readCanvas, readData, readObject, readSelection, readTreeRow, settle, startViewer, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

const { openViewer, readErrors, close } = await startViewer();
const TOLERANCE = 0.001;
const START_SCENE = {
	kind: "scene3d", version: 1, materials: [{ name: "gray", type: "lit", baseColorFactor: [0.6, 0.6, 0.6], roughnessFactor: 0.6 }],
	light: { sunColor: [0.2, 0.2, 0.25], pointLights: [{ position: [1, 1.5, 1], color: [1, 0.5, 0.2], intensity: 4, range: 6 }, { position: [-1, 3, 0], color: [0.3, 0.6, 1], intensity: 8, range: 8, direction: [0.3, -1, 0.2], outerConeAngle: 0.7 }] },
	cameras: [{ name: "main", fieldOfView: 0.8, eyePosition: [4, 4, 7], targetPosition: [0, 0.5, 0] }, { name: "rear", fieldOfView: 0.8, eyePosition: [0, 2, 5], targetPosition: [0, 1, 0] }],
	reflectionProbes: [{ name: "hall", position: [0, 1, 0], minimum: [-3, 0, -3], maximum: [3, 3, 3] }],
	objects: [{ name: "floor", mesh: { type: "plane", width: 10, height: 10 }, material: "gray" }, { name: "cart", position: [1, 0.5, 0], rotation: [0, 0.707107, 0, 0.707107], mesh: { type: "box" }, material: "gray" }],
};

function isNear(first, second) {
	return first.length === second.length && first.every((value, index) => Math.abs(value - second[index]) < TOLERANCE);
}

//==============================================================================
// 엔진이 지금 쓰는 빛과 카메라의 자리.
//==============================================================================
function readEngine(page) {
	return page.evaluate(() => {
		const scene = window.sceneViewer.getDocument().getScene();
		scene.refreshLayout();
		const lightEnvironment = scene.getRenderer().getLightSet().getLightEnvironment();
		return { lights: lightEnvironment.getPointLights().map((light) => ({ position: Array.from(light.position), direction: light.direction !== undefined && light.direction !== null ? Array.from(light.direction) : null })), cameras: JSON.parse(scene.toJsonText()).cameras };
	});
}

async function dropRow(page, name, targetName) {
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection([]));
	await settle(page);
	const [from, to] = [await readTreeRow(page, name), await readTreeRow(page, targetName)];
	await drag(page, [from.x, from.y], [to.x, to.y]);
}

try {
	const page = await openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await dropFiles(page, [["lights.scene3d.json", { text: JSON.stringify(START_SCENE) }]]);
	await waitForData(page, (data) => data.objects.length === 2);
	await waitForStatus(page, "Ready");
	await execute(page, "lookThrough", "main");
	check(await page.evaluate(() => {
		const canvas = document.querySelector(".viewportCanvas");
		const webGL2RenderingContext = canvas.getContext("webgl2");
		const viewport = webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT);
		return viewport[2] === canvas.width && viewport[3] === canvas.height;
	}), "후처리가 없는 씬에서도 격자를 캔버스 전체에 그린다");

	//==============================================================================
	// 1. 이름 없는 빛을 물체로.
	//==============================================================================
	const startImage = await readCanvas(page);
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["light:0", "light:1"]));
	await execute(page, "convertLight");
	let data = await readData(page);
	check(data.light.pointLights === undefined && data.objects.length === 4, "이름 없는 빛이 물체가 된다");
	checkEqual((await readSelection(page)).join(), "object:point light,object:spot light", "바뀐 물체를 고른다");
	checkEqual((await readObject(page, "spot light")).light.type, "spot", "방향이 있던 빛은 스포트라이트");
	const converted = await readEngine(page);
	const wantedDirection = [0.3, -1, 0.2].map((value) => value / Math.hypot(0.3, 1, 0.2));
	check(isNear(converted.lights[1].direction, wantedDirection), "비추는 쪽이 같다: " + converted.lights[1].direction);
	await pressKeys(page, "Control", "KeyZ");
	check(await readCanvas(page) === startImage, "되돌리면 화면이 바이트까지 같다");

	//==============================================================================
	// 2. 끌어서 달기. (이름 없는 빛은 달면서 물체가 된다)
	//==============================================================================
	await dropRow(page, "Point Light 1", "cart");
	const lamp = await readObject(page, "point light");
	check(lamp !== undefined && lamp.parent === "cart", "끌어 놓은 빛이 물체에 달린다");
	check(isNear((await readEngine(page)).lights[1].position, [1, 1.5, 1]), "달아도 비추는 자리는 그대로: " + JSON.stringify(await readEngine(page)));
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:point light"]));
	await pressKeys(page, "F2");
	await page.keyboard.type("lamp");
	await page.keyboard.press("Enter");
	await settle(page);
	checkEqual((await readObject(page, "lamp")).parent, "cart", "빛의 이름을 고친다");
	await page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const current = sceneDocument.getData();
		sceneDocument.change("tool.move", { ...current, objects: current.objects.map((object) => object.name === "cart" ? { ...object, position: [3, 0.5, 0] } : object) });
	});
	await settle(page);
	check(isNear((await readEngine(page)).lights[1].position, [3, 1.5, 1]), "부모를 옮기면 빛이 따라간다");
	await pressKeys(page, "Control", "KeyZ");

	//==============================================================================
	// 3. 카메라와 반사 프로브.
	//==============================================================================
	await dropRow(page, "rear", "cart");
	await dropRow(page, "hall", "cart");
	data = await readData(page);
	checkEqual(`${data.cameras[1].parent} ${data.reflectionProbes[0].parent}`, "cart cart", "카메라와 반사 프로브가 물체에 달린다");
	check(isNear(data.cameras[1].eyePosition, [-5, 1.5, -1]) || isNear(data.cameras[1].eyePosition, [-5, 1.5, 1]), "카메라의 값은 부모의 좌표: " + data.cameras[1].eyePosition);
	const readPlaces = () => page.evaluate(() => {
		const sceneViewer = window.sceneViewer;
		return ["camera:rear", "probe:0"].map((id) => {
			sceneViewer.getDocument().setSelection([id]);
			return sceneViewer.getViewport().readPivotPlacement().position;
		});
	});
	let placeList = await readPlaces();
	check(isNear(placeList[0], [0, 2, 5]) && isNear(placeList[1], [0, 1, 0]), "월드의 자리는 그대로: " + JSON.stringify(placeList));
	checkEqual(await page.evaluate(() => Array.from(document.querySelectorAll(".treeRow")).sort((first, second) => parseFloat(first.style.top) - parseFloat(second.style.top)).map((row) => `${row.getAttribute("aria-level")}${row.querySelector(".treeName").textContent}`).join()), "1Directional Light (Sun),1main,1Spot Light 1,1floor,1cart,2rear,2hall,2lamp", "하이어라키의 줄");
	await execute(page, "lookThrough", "rear");
	const eye = await page.evaluate(() => window.sceneViewer.getDocument().getScene().getCamera().getEyePosition().toArray());
	check(isNear(eye, [0, 2, 5]), "달린 카메라로 본다: " + eye);
	await page.evaluate(() => window.sceneViewer.getViewport().getCamera().rotate(Math.PI / 2, 0));
	await settle(page);
	const turned = await page.evaluate(() => window.sceneViewer.getDocument().getScene().getCamera().getEyePosition().toArray());
	check(isNear(turned, [5, 2, 0]), "달린 카메라로 보며 돌아도 월드에서 돈다: " + turned);
	await page.evaluate(() => window.sceneViewer.getDocument().undo());
	await execute(page, "lookThrough", "main");
	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:cart"]));
	await pressKeys(page, "F2");
	await page.keyboard.type("wagon");
	await page.keyboard.press("Enter");
	await settle(page);
	data = await readData(page);
	checkEqual(`${data.cameras[1].parent} ${data.reflectionProbes[0].parent} ${data.objects.find((object) => object.name === "lamp").parent}`, "wagon wagon wagon", "부모의 이름을 바꾸면 달린 것도 따라간다");
	const attachedImage = await readCanvas(page);
	const attachedText = (await downloadSceneText(page)).text;

	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:wagon"]));
	await execute(page, "delete");
	data = await readData(page);
	check(data.cameras.length === 1 && data.reflectionProbes === undefined && data.objects.length === 1, "물체를 지우면 달린 것도 지워진다: " + JSON.stringify(data));
	await pressKeys(page, "Control", "KeyZ");
	check(await readCanvas(page) === attachedImage, "되돌리면 화면이 바이트까지 같다");
	checkEqual((await downloadSceneText(page)).text, attachedText, "되돌리면 글도 같다");
	checkEqual((await readEngine(page)).cameras.filter((camera) => camera.parent === "wagon").length, 1, "엔진에도 달린 카메라가 돌아온다");

	await page.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:wagon"]));
	await execute(page, "duplicate");
	data = await readData(page);
	checkEqual(`${data.cameras.map((camera) => camera.parent).join()} ${data.reflectionProbes.map((probe) => probe.parent).join()} ${data.objects.filter((object) => object.light !== undefined).map((object) => object.parent).join()}`, ",wagon,wagon 2 wagon,wagon 2 wagon,wagon 2", "복제하면 달린 것도 복제한다");
	await pressKeys(page, "Control", "KeyZ");
	await dropRow(page, "rear", "Directional Light (Sun)");
	data = await readData(page);
	check(data.cameras[1].parent === undefined && isNear(data.cameras[1].eyePosition, [0, 2, 5]) && data.cameras[1].upDirection === undefined, "맨 위에 놓으면 떼고 자리는 그대로: " + JSON.stringify(data.cameras[1]));
	await pressKeys(page, "Control", "KeyZ");
	await page.close();

	//==============================================================================
	// 4. 프리팹.
	//==============================================================================
	const prefabPage = await openViewer("?lang=ko");
	await waitForStatus(prefabPage, "준비됨");
	await dropFiles(prefabPage, [["lamp.scene3d.json", { text: attachedText }]]);
	await waitForData(prefabPage, (current) => current.objects.length === 3);
	await waitForStatus(prefabPage, "준비됨");
	await prefabPage.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:wagon"]));
	await execute(prefabPage, "createPrefab");
	await waitForData(prefabPage, (current) => current.objects.some((object) => object.prefab !== undefined));
	await prefabPage.evaluate(() => window.sceneViewer.getDocument().setSelection(["object:wagon"]));
	await execute(prefabPage, "duplicate");
	data = await readData(prefabPage);
	check(data.objects.filter((object) => object.prefab !== undefined).length === 2, "프리팹을 둘 놓는다: " + JSON.stringify(data.objects));
	checkEqual((await readEngine(prefabPage)).lights.length, 3, "이름 없는 빛 하나와 놓은 것마다 하나");
	await prefabPage.close();
	checkEqual(readErrors(), "", "페이지 오류");
}
finally {
	await close();
}

finish("씬 에디터의 빛과 카메라를 물체에 달기");
