//==============================================================================
// 씬 에디터로 맵을 고치는 일. (크롬)
// - 지형의 구멍 뚫기와 메우기, 크기와 해상도와 높이 범위 바꾸기, 고른 물체 아래의 폴리지 지우기, 심는 조건에 맞지 않게 된 것 지우기와
//   그 되돌리기, 지형을 지웠다 되살린 뒤의 되돌리기, 저장한 파일로 다시 열기까지 본다.
// - 카드를 눌러 더한 것이 벽에 뜨지 않고 바닥에 서는지, 물체를 고른 채로 더한 폴리지가 지형에 심어지는지도 본다.
//==============================================================================
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { dropFiles, execute, readData, settle, startViewer, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

//==============================================================================
// 지형과 폴리지의 지금 값. (파일 바이트의 지문까지, 땅이 없는 자리에 뜬 것의 수)
//==============================================================================
function readMap(page) {
	return page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		const terrainData = viewerDocument.readTerrainData("terrain");
		const foliageData = viewerDocument.readFoliageData("foliage");
		const readMark = (bytes) => bytes.reduce((mark, value) => (Math.imul(mark, 31) + value) >>> 0, 7);
		const surface = viewerDocument.getScene().findObject("foliage").createFoliageSurface();
		return {
			holeCount: terrainData.hasHoles() ? terrainData.getHoles().reduce((sum, value) => sum + value, 0) : 0, resolution: terrainData.getResolution(), width: terrainData.getWidth(), depth: terrainData.getDepth(), range: terrainData.readHeightRange(),
			drawnWidth: viewerDocument.getScene().findObject("terrain").getTerrain().getBounds().maximum[0], count: foliageData.getInstanceCount(), floatingCount: foliageData.findUnsupportedInstances(surface).length,
			gap: foliageData.findInstances(120, 120, 1000).reduce((gap, id) => {
				const { position, typeIndex } = foliageData.getInstance(id);
				const point = surface(position.x, position.z);
				return point !== null ? Math.max(gap, Math.abs(point.height + foliageData.getType(typeIndex).verticalOffset - position.y)) : gap;
			}, 0),
			mark: readMark(terrainData.writeBytes()) + " " + readMark(foliageData.writeBytes()),
		};
	});
}

async function stroke(page, pointList) {
	const [left, top, width, height] = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left, rect.top, rect.width, rect.height];
	});
	await page.mouse.move(left + width * pointList[0][0], top + height * pointList[0][1]);
	await page.mouse.down();
	for (const [x, y] of pointList.slice(1)) {
		await page.mouse.move(left + width * x, top + height * y, { steps: 8 });
	}
	await new Promise((resolve) => setTimeout(resolve, 150));
	await page.mouse.up();
	await settle(page);
}

async function writeDialogNumber(page, rowName, text) {
	const point = await page.evaluate((name) => {
		const rect = document.querySelector(`dialog [data-row=${name}] .numberField`).getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	}, rowName);
	await page.mouse.click(...point);
	await page.evaluate(() => document.activeElement.select());
	await page.keyboard.type(text);
	await page.evaluate(() => document.activeElement.blur());
}

async function chooseDialogItem(page, rowName, text) {
	await page.click(`dialog [data-row=${rowName}] .selectField`);
	await page.evaluate((wanted) => Array.from(document.querySelectorAll(".menuItem, [role=menuitem], [role=menuitemradio]")).find((element) => element.textContent.includes(wanted)).click(), text);
}

async function openDialog(page, commandId, value) {
	await page.evaluate((id, commandValue) => {
		window.sceneViewer.executeCommand(id, commandValue);
	}, commandId, value);
	await page.waitForSelector("dialog[open]");
}

const readUndoLabel = (page) => page.evaluate(() => window.sceneViewer.getDocument().getUndoLabel());
const select = (page, id) => page.evaluate((name) => window.sceneViewer.getDocument().setSelection([name]), id);

const viewer = await startViewer();
try {
	const page = await viewer.openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await execute(page, "newFromTemplate", "terrain");
	await waitForData(page, (value) => value.objects.some((object) => object.foliage !== undefined));
	const first = await readMap(page);
	check(first.count > 1000 && first.floatingCount === 0 && first.gap < 1e-4, "심은 것이 땅에 붙어 있다");

	// 구멍 뚫기. (그 위의 것도 같은 걸음에 지운다)
	await select(page, "object:terrain");
	await execute(page, "tool.terrain");
	await page.keyboard.press("6");
	checkEqual(await page.evaluate(() => window.sceneViewer.getViewport().getTool("terrain").getSettings().brush), "hole", "6 이 구멍 붓이다");
	await settle(page);
	checkEqual(await page.evaluate(() => ["brushStrength", "brushFalloff"].every((name) => document.querySelector(`[data-row=${name}]`).hidden) && !document.querySelector("[data-row=brushRadius]").hidden), true, "구멍 붓은 크기만 고른다");
	await stroke(page, [[0.45, 0.6], [0.55, 0.62]]);
	const holed = await readMap(page);
	check(holed.holeCount > 50, "끌면 뚫린다: " + holed.holeCount);
	check(holed.count < first.count && holed.floatingCount === 0, "구멍 위의 폴리지도 사라진다");
	checkEqual(await readUndoLabel(page), "terrainHole", "되돌리기의 이름");
	// 구멍 위를 Shift 로 눌러 메우기.
	await page.keyboard.down("Shift");
	await stroke(page, [[0.45, 0.6]]);
	await page.keyboard.up("Shift");
	const filled = await readMap(page);
	check(filled.holeCount > 0 && filled.holeCount < holed.holeCount, "Shift 를 누르면 메운다: " + filled.holeCount);
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, holed.mark, "메운 것을 되돌린다");
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, first.mark, "뚫은 것과 지운 폴리지를 한 번에 되돌린다");
	await execute(page, "redo");
	checkEqual((await readMap(page)).mark, holed.mark, "다시 하면 같다");
	// 누르고 있는 동안의 Esc 는 통째로 물린다.
	const [centerX, centerY] = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width * 0.3, rect.top + rect.height * 0.7];
	});
	await page.mouse.move(centerX, centerY);
	await page.mouse.down();
	await settle(page);
	check((await readMap(page)).holeCount > holed.holeCount, "누르자마자 뚫린다");
	await page.keyboard.press("Escape");
	await page.mouse.up();
	await settle(page);
	checkEqual((await readMap(page)).mark, holed.mark, "Esc 로 물린다");

	// 크기, 해상도, 높이 범위 바꾸기.
	await openDialog(page, "resizeTerrain", "terrain");
	checkEqual(await page.evaluate(() => document.querySelector("dialog [data-row=terrainSizeMode]").hidden), true, "크기가 그대로면 늘리는 방법을 묻지 않는다");
	await writeDialogNumber(page, "terrainWidth", "120");
	checkEqual(await page.evaluate(() => document.querySelector("dialog [data-row=terrainSizeMode]").hidden), false, "크기를 바꾸면 묻는다");
	await chooseDialogItem(page, "terrainResolution", "129");
	await writeDialogNumber(page, "terrainMaximumHeight", "20");
	await page.click("dialog .button.primary");
	await settle(page);
	const resized = await readMap(page);
	checkEqual([resized.width, resized.depth, resized.resolution, resized.drawnWidth].join(), "120,240,129,120", "창에 적은 크기와 해상도가 그림까지 닿는다");
	check(resized.range.maximum <= 20.001 && resized.range.maximum > 5, "높이 범위를 낮춘다: " + resized.range.maximum);
	check(resized.count < holed.count && resized.count > 100 && resized.floatingCount === 0 && resized.gap < 1e-4, "심은 것이 새 땅에 붙고 밖의 것은 사라진다");
	checkEqual(await readUndoLabel(page), "resizeTerrain", "되돌리기의 이름");
	await stroke(page, [[0.2, 0.55], [0.21, 0.55]]);
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, resized.mark, "바꾼 지형에서 한 일을 되돌린다");
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, holed.mark, "크기를 되돌리면 폴리지까지 그대로다");
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, first.mark, "그 앞의 붓질까지 되돌린다");
	await execute(page, "redo");
	await execute(page, "redo");
	checkEqual((await readMap(page)).mark, resized.mark, "붓질과 크기를 차례로 다시 한다");

	// 지형을 지웠다 되살리자마자 크기까지 되돌리기.
	await execute(page, "undo");
	await openDialog(page, "resizeTerrain", "terrain");
	await writeDialogNumber(page, "terrainWidth", "480");
	await chooseDialogItem(page, "terrainSizeMode", "Stretch");
	await page.click("dialog .button.primary");
	await settle(page);
	const stretched = await readMap(page);
	checkEqual([stretched.width, stretched.holeCount > 0].join(), "480,true", "늘리면 구멍도 늘어난다");
	await select(page, "object:terrain");
	await execute(page, "delete");
	checkEqual((await readData(page)).objects.some((object) => object.terrain !== undefined), false, "지형을 지운다");
	await page.evaluate(() => {
		window.sceneViewer.getDocument().undo();
		window.sceneViewer.getDocument().undo();
	});
	await page.evaluate(() => window.sceneViewer.getDocument().waitUntilIdle());
	await settle(page);
	const restored = await readMap(page);
	checkEqual([restored.mark, restored.drawnWidth].join(), [holed.mark, 240].join(), "읽는 중에 되돌려도 앞의 땅이다");
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, first.mark, "그 앞의 붓질까지 되돌린다");

	// 고른 물체 아래의 폴리지 지우기.
	await page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		const data = viewerDocument.getData();
		viewerDocument.change("add", { ...data, objects: [...data.objects, { name: "house", position: [6, 0, 6] }, { name: "wall", parent: "house", mesh: { type: "box", width: 12, height: 6, depth: 9 } }, { name: "bridge", position: [-14, 12, 6], mesh: { type: "box", width: 12, height: 1, depth: 9 } }] }, { selection: ["object:bridge"] });
	});
	await settle(page);
	await openDialog(page, "clearFoliageUnder");
	checkEqual(await page.evaluate(() => [document.querySelector("dialog .clearCount").textContent, document.querySelector("dialog .danger").disabled].join()), "No foliage in this range.,true", "높은 다리 아래는 남는다");
	await writeDialogNumber(page, "clearHeight", "30");
	check(await page.evaluate(() => /^\d+ instances/.test(document.querySelector("dialog .clearCount").textContent) && !document.querySelector("dialog .danger").disabled), "높이를 올리면 든다");
	await writeDialogNumber(page, "clearHeight", "2");
	await page.keyboard.press("Escape");
	await select(page, "object:house");
	await openDialog(page, "clearFoliageUnder");
	const wantedCount = await page.evaluate(() => Number(document.querySelector("dialog .clearCount").textContent.replace(/\D/g, "")));
	await page.click("dialog .danger");
	await settle(page);
	const cleared = await readMap(page);
	checkEqual(first.count - cleared.count, wantedCount, "창에 보인 수만큼 지운다");
	check(wantedCount > 50, "딸린 벽 아래의 풀이 넉넉하다: " + wantedCount);
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, first.mark, "지운 것을 되돌린다");

	// 길을 칠한 뒤 조건에 맞지 않게 된 것 지우기.
	await execute(page, "clearUnfitFoliage", "foliage");
	checkEqual((await readMap(page)).mark, first.mark, "처음에는 모두 조건에 맞는다");
	await select(page, "object:terrain");
	await execute(page, "brush.paint");
	await page.evaluate(() => window.sceneViewer.getViewport().getTool("terrain").setSettings({ layerIndex: 1, strength: 1, radius: 6 }));
	await stroke(page, [[0.3, 0.65], [0.5, 0.65], [0.3, 0.65]]);
	const painted = await readMap(page);
	checkEqual(painted.count, first.count, "칠하기만으로는 지우지 않는다");
	await select(page, "object:foliage");
	await settle(page);
	await page.evaluate(() => Array.from(document.querySelectorAll(".inspector button, .button")).find((button) => button.textContent.includes("Remove Misplaced")).click());
	await settle(page);
	const fitted = await readMap(page);
	check(fitted.count < painted.count, "길 위의 풀을 지운다: " + (painted.count - fitted.count));
	await execute(page, "undo");
	checkEqual((await readMap(page)).mark, painted.mark, "되돌린다");
	await execute(page, "redo");

	// 저장한 파일로 다시 열기.
	await select(page, "object:terrain");
	await execute(page, "brush.hole");
	await stroke(page, [[0.45, 0.6], [0.55, 0.62]]);
	const last = await readMap(page);
	const saved = await page.evaluate(async () => {
		window.downloadList.length = 0;
		window.sceneViewer.executeCommand("downloadScene");
		return Promise.all(window.downloadList.map(async ({ name, blob }) => [name, { bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) }]));
	});
	const secondPage = await viewer.openViewer("?lang=en");
	await waitForStatus(secondPage, "Ready");
	await dropFiles(secondPage, saved);
	await waitForData(secondPage, (value) => value.objects.some((object) => object.name === "house"));
	await secondPage.waitForFunction(() => window.sceneViewer.getDocument().readFoliageData("foliage") !== null && window.sceneViewer.getDocument().readTerrainData("terrain") !== null);
	const reopened = await readMap(secondPage);
	checkEqual([reopened.mark, reopened.holeCount].join(), [last.mark, last.holeCount].join(), "다시 열면 구멍과 폴리지가 같다");
	checkNear(reopened.gap, 0, 1e-3, "땅에 붙어 있다");
	await secondPage.close();

	// 지울 것이 없을 때의 안내. (레이어를 가리지 않는 종류뿐이면 그 까닭까지)
	const pressUnfit = async () => {
		// 알림은 몇 초 뒤에 사라진다. 느린 기계에서도 놓치지 않게 뜨는 순간에 적는다.
		await page.evaluate(() => {
			document.querySelectorAll(".toast").forEach((element) => element.remove());
			window.toastText = null;
			new MutationObserver((recordList, observer) => {
				const toast = document.querySelector(".toast");
				if (toast !== null) {
					window.toastText = toast.textContent;
					observer.disconnect();
				}
			}).observe(document.querySelector(".toastList"), { childList: true });
		});
		await execute(page, "clearUnfitFoliage", "foliage");
		return page.evaluate(() => window.toastText);
	};
	check((await pressUnfit()).startsWith("Everything meets"), "모두 맞는다");
	await page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		const foliageData = viewerDocument.readFoliageData("foliage");
		viewerDocument.changeFoliage("foliageLayer", "foliage", Array.from({ length: foliageData.getTypeCount() }, (value, typeIndex) => ({ kind: "set", typeIndex: typeIndex, after: { ...foliageData.getType(typeIndex), layerIndex: -1 } })));
	});
	await settle(page);
	check((await pressUnfit()).includes("Terrain Layer"), "레이어를 고르라고 알린다");

	// 충돌 선은 구멍을 건너뛴다.
	await execute(page, "addAllColliders");
	const readLineCount = () => page.evaluate(() => {
		const collisionView = window.sceneViewer.getCollisionView();
		collisionView.setColliderShown(true);
		return collisionView.readShapeItems().reduce((count, item) => Math.max(count, item.positions.length / 6), 0);
	});
	const holedLineCount = await readLineCount();
	await page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		viewerDocument.setSelection(["object:terrain"]);
	});
	await execute(page, "undo"); // 충돌.
	await execute(page, "undo"); // 레이어.
	await execute(page, "undo"); // 구멍.
	await execute(page, "addAllColliders");
	check(await readLineCount() > holedLineCount && holedLineCount > 0, "구멍만큼 선이 적다: " + holedLineCount);
	await page.evaluate(() => window.sceneViewer.getCollisionView().setColliderShown(false));

	// 카드를 눌러 더하기. (화면 가운데가 벽이면 그 앞의 바닥에)
	const emptyPage = await viewer.openViewer("?lang=en");
	await waitForStatus(emptyPage, "Ready");
	await execute(emptyPage, "newFromTemplate", "empty");
	await emptyPage.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		viewerDocument.change("add", { ...viewerDocument.getData(), objects: [{ name: "wall", mesh: { type: "box", width: 20, height: 10, depth: 1 }, position: [0, 5, -3] }] });
	});
	await settle(emptyPage);
	await emptyPage.evaluate(() => window.sceneViewer.getViewport().getCamera().setFreeView({ target: [0, 5, 0], distance: 10, azimuth: 0, elevation: 0, isOrthographic: false, orthographicHeight: 6, fieldOfView: 0.8 }));
	await settle(emptyPage);
	await emptyPage.evaluate(() => document.querySelector(".assetCard[data-id='mesh:box']").click());
	await settle(emptyPage);
	const box = (await readData(emptyPage)).objects.at(-1);
	checkNear(box.position[1], (box.mesh.height ?? 1) / 2, 1e-3, "바닥에 선다: " + JSON.stringify(box.position));
	check(box.position[2] > -2.51 + 0.4, "벽 앞이다: " + JSON.stringify(box.position));

	// 새 폴리지를 심을 땅. (상자를 고르고 있어도 지형)
	await openDialog(emptyPage, "createTerrain");
	await emptyPage.click("dialog .primary");
	await waitForData(emptyPage, (value) => value.objects.some((object) => object.terrain !== undefined));
	await settle(emptyPage);
	await select(emptyPage, "object:" + box.name);
	await execute(emptyPage, "createFoliage");
	await waitForData(emptyPage, (value) => value.objects.some((object) => object.foliage !== undefined));
	checkEqual((await readData(emptyPage)).objects.find((object) => object.foliage !== undefined).foliage.surface, "terrain", "지형에 심는다");
	await emptyPage.close();
	checkEqual(viewer.readErrors(), "", "페이지 오류");

	// 읽지 못한 까닭은 화면의 언어로. (콘솔에는 엔진의 글이 남는다)
	const errorPage = await viewer.openViewer("?lang=en");
	await waitForStatus(errorPage, "Ready");
	const readErrorToast = async (sceneText) => {
		await errorPage.evaluate(() => document.querySelectorAll(".toast").forEach((element) => element.remove()));
		await dropFiles(errorPage, [["wrong.scene3d.json", { bytes: Array.from(new TextEncoder().encode(sceneText)) }]]);
		await errorPage.waitForSelector(".toast.isError");
		return errorPage.evaluate(() => document.querySelector(".toast.isError").textContent);
	};
	await execute(errorPage, "newFromTemplate", "studio");
	const createText = (objects) => JSON.stringify({ kind: "scene3d", version: 1, objects: objects });
	checkEqual(await readErrorToast(createText([{ name: "a" }, { name: "b", mesh: { type: "stairs", stepCount: 0 } }])), "Could not load: objects[1].mesh.stepCount must be a whole number from 1 to 256.", "틀린 칸");
	checkEqual(await readErrorToast(createText([{ name: "a", material: "steel" }])), "Could not load: There is no material \"steel\". objects \"a\"", "없는 재질");
	checkEqual(/[\uac00-\ud7a3]/.test(await readErrorToast("{")), false, "JSON 이 아닌 글");
}
finally {
	await viewer.close();
}
finish("씬 에디터로 맵 고치기");
