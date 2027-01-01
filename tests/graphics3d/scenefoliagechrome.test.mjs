//==============================================================================
// 씬 에디터의 폴리지. (크롬)
// - 땅이 없을 때 지형부터 만들기, 마우스로 심고 지우기, 하나씩 놓기와 고르기, 되돌리기와 다시 하기, 종류 더하기와 빼기와 값,
//   모델 파일을 놓아 종류로, 지형을 깎으면 따라 붙기, 저장한 파일로 다시 열기, 폴더에 저장하기, 깨진 파일까지 본다.
//==============================================================================
import { check, checkEqual, checkNear, finish } from "../testcheck.mjs";
import { dropFiles, execute, FOX_PATH, readData, settle, startViewer, waitForData, waitForStatus } from "./sceneviewerpage.mjs";

//==============================================================================
// 씬 화면의 비율 자리를 창의 점으로.
//==============================================================================
function readPoint(page, ratioX, ratioY) {
	return page.evaluate((x, y) => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return [rect.left + rect.width * x, rect.top + rect.height * y];
	}, ratioX, ratioY);
}

async function stroke(page, pointList, holdMilliseconds = 0) {
	await page.mouse.move(...await readPoint(page, ...pointList[0]));
	await page.mouse.down();
	for (const point of pointList.slice(1)) {
		await page.mouse.move(...await readPoint(page, ...point), { steps: 8 });
	}
	await new Promise((resolve) => setTimeout(resolve, holdMilliseconds));
	await page.mouse.up();
	await settle(page);
}

//==============================================================================
// 심은 것의 지금 값. (종류마다 심은 수, 종류의 수, 심은 것의 땅과의 가장 큰 틈, 자료의 지문)
//==============================================================================
function readFoliage(page) {
	return page.evaluate(() => {
		const viewerDocument = window.sceneViewer.getDocument();
		const object = viewerDocument.getData().objects.find((entry) => entry.foliage !== undefined);
		const data = object !== undefined ? viewerDocument.readFoliageData(object.name) : null;
		if (data === null) {
			return null;
		}
		const countList = Array.from({ length: data.getTypeCount() }, (value, typeIndex) => data.getInstanceCount(typeIndex));
		const surface = viewerDocument.getScene().findObject(object.name).createFoliageSurface();
		let gap = 0;
		for (const id of data.findInstances(0, 0, 1000)) {
			const instance = data.getInstance(id);
			const point = surface !== null ? surface(instance.position.x, instance.position.z) : null;
			const offset = data.getType(instance.typeIndex).verticalOffset;
			gap = point !== null ? Math.max(gap, Math.abs(point.height + offset - instance.position.y)) : Infinity;
		}
		return {
			name: object.name, countList: countList, count: countList.reduce((sum, count) => sum + count, 0), typeNameList: countList.map((count, typeIndex) => data.getType(typeIndex).name), gap: gap,
			drawnTypeCount: object.foliage.types.length, mark: data.writeBytes().reduce((mark, value) => (Math.imul(mark, 31) + value) >>> 0, 7),
		};
	});
}

const readTool = (page) => page.evaluate(() => [window.sceneViewer.getViewport().getToolName(), window.sceneViewer.getViewport().getTool("foliage").getSettings()]);
const readPickedCount = (page) => page.evaluate(() => window.sceneViewer.getViewport().getTool("foliage").readPickedIdList().length);
const readUndoLabel = (page) => page.evaluate(() => window.sceneViewer.getDocument().getUndoLabel());
const isDirty = (page) => page.evaluate(() => window.sceneViewer.getDocument().isDirty());

async function clickElement(page, selector) {
	const point = await page.evaluate((target) => {
		const element = document.querySelector(target);
		element.scrollIntoView({ block: "center" });
		const rect = element.getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	}, selector);
	await page.mouse.click(...point);
	await settle(page);
}

const viewer = await startViewer();
try {
	const page = await viewer.openViewer("?lang=en");
	await waitForStatus(page, "Ready");
	await execute(page, "newFromTemplate", "studio");
	await waitForData(page, (data) => data.objects.some((object) => object.name === "floor"));

	// 땅이 없으면 지형을 만들고 이어서 심는다.
	await page.keyboard.press("p");
	await page.waitForSelector("dialog[open] .terrainBody");
	await page.click("dialog .button.primary");
	await waitForData(page, (data) => data.objects.some((object) => object.foliage !== undefined));
	let data = await readData(page);
	const made = data.objects.find((object) => object.foliage !== undefined);
	checkEqual([made.parent, made.foliage.surface].join(), "terrain,terrain", "지형의 자식으로 만들고 그 위에 심는다");
	checkEqual((await readTool(page))[0], "foliage", "만들면 붓을 쥔다");
	let foliage = await readFoliage(page);
	check(foliage.count === 0 && foliage.typeNameList.length >= 4 && foliage.drawnTypeCount === foliage.typeNameList.length, "처음 종류가 들어 있고 심은 것은 없다: " + foliage.typeNameList.join());
	check(await page.evaluate(() => document.querySelector("[data-row=rotationAngle]") === null && document.querySelector("[data-row=scale]") === null), "폴리지에는 회전과 스케일 칸이 없다");

	// 언덕을 올리고 심는다.
	await execute(page, "tool.terrain");
	await page.evaluate(() => window.sceneViewer.getViewport().getTool("terrain").setSettings({ radius: 25, strength: 0.8 }));
	await stroke(page, [[0.5, 0.5], [0.52, 0.5]], 600);
	await execute(page, "tool.foliage");
	await clickElement(page, "[data-foliage-type='0']");
	await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
	const planted = await readFoliage(page);
	check(planted.countList[0] > 200 && planted.count === planted.countList[0], `고른 종류만 심는다 (${planted.countList.join()})`);
	check(planted.gap < 0.01, `언덕에 붙는다 (${planted.gap.toFixed(4)})`);
	checkEqual(await readUndoLabel(page), "foliagePlant", "되돌리기의 이름");
	await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
	const strokeCountList = [planted.countList[0], (await readFoliage(page)).countList[0]];
	for (let strokeIndex = 0; strokeIndex < 4; ++strokeIndex) {
		await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
		strokeCountList.push((await readFoliage(page)).countList[0]);
	}
	check(strokeCountList[5] < strokeCountList[4] * 1.1, `같은 자리에 되풀이해 칠해도 끝없이 늘지 않는다 (${strokeCountList.join()})`);
	for (let strokeIndex = 1; strokeIndex < strokeCountList.length; ++strokeIndex) {
		if (strokeCountList[strokeIndex] !== strokeCountList[strokeIndex - 1]) { // 자리가 다 차서 아무것도 심지 않은 붓질은 되돌리기에 남지 않는다.
			await execute(page, "undo");
		}
	}
	checkEqual((await readFoliage(page)).mark, planted.mark, "붓질 하나를 한 번에 되돌린다");
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).count, 0, "첫 붓질까지 되돌린다");
	await execute(page, "redo");
	checkEqual((await readFoliage(page)).mark, planted.mark, "다시 하면 같은 자료다");

	// Shift 로 여럿 고르기, 단축키.
	await page.keyboard.down("Shift");
	await clickElement(page, "[data-foliage-type='3']");
	await page.keyboard.up("Shift");
	checkEqual((await readTool(page))[1].typeIndexList.join(), "0,3", "Shift 와 클릭으로 여럿을 고른다");
	const radius = (await readTool(page))[1].radius;
	await page.keyboard.press("]");
	check((await readTool(page))[1].radius > radius, "] 로 붓이 커진다");
	await page.keyboard.press("[");

	// 지우기. (Shift 로 고른 종류만, 지우기 붓은 모든 종류)
	await clickElement(page, "[data-foliage-type='4']");
	await page.evaluate(() => window.sceneViewer.getViewport().getTool("foliage").setSettings({ radius: 14 }));
	await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
	const mixed = await readFoliage(page);
	check(mixed.countList[4] > 0, `나무도 심는다 (${mixed.countList.join()})`);
	await page.keyboard.down("Shift");
	await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
	await page.keyboard.up("Shift");
	let erased = await readFoliage(page);
	check(erased.countList[4] < mixed.countList[4] && erased.countList[0] === mixed.countList[0], "Shift 는 고른 종류만 지운다");
	checkEqual(await readUndoLabel(page), "foliageErase", "지우기의 이름");
	await execute(page, "undo");
	await page.keyboard.press("2");
	checkEqual((await readTool(page))[1].brush, "erase", "숫자로 붓의 갈래");
	await stroke(page, [[0.4, 0.5], [0.6, 0.55]]);
	erased = await readFoliage(page);
	check(erased.countList[0] < mixed.countList[0] * 0.5 && erased.countList[4] < mixed.countList[4], `지우기 붓은 모든 종류를 지운다 (${erased.countList.join()})`);
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).mark, mixed.mark, "지운 것이 그대로 돌아온다");

	// 하나씩 놓기, 고르기, 옮기기, 삭제. (심은 나무가 겹치지 않는 자리)
	await page.keyboard.press("3");
	await clickElement(page, "[data-foliage-type='5']");
	await stroke(page, [[0.2, 0.85]]);
	checkEqual((await readFoliage(page)).countList[5], 1, "한 번 누르면 하나를 놓는다");
	await page.keyboard.press("4");
	await stroke(page, [[0.2, 0.85]]);
	checkEqual(await readPickedCount(page), 1, "눌러서 고른다");
	const placed = await readFoliage(page);
	await stroke(page, [[0.2, 0.85], [0.26, 0.87]]);
	const moved = await readFoliage(page);
	check(moved.mark !== placed.mark && moved.count === placed.count && moved.gap < 0.01, `끌어서 옮기고 땅에 붙는다 (${moved.mark !== placed.mark}, ${moved.countList.join()} ${placed.countList.join()}, ${moved.gap})`);
	checkEqual(await readUndoLabel(page), "foliageMove", "옮기기의 이름");
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).mark, placed.mark, "옮긴 것을 되돌린다");
	await stroke(page, [[0.2, 0.85]]);
	await page.keyboard.press("Delete");
	await settle(page);
	checkEqual((await readFoliage(page)).countList[5], 0, "Delete 로 지운다");
	check((await readData(page)).objects.some((object) => object.foliage !== undefined), "Delete 는 폴리지 물체를 지우지 않는다");
	await page.keyboard.press("1");

	// 지형을 깎으면 따라 붙고, 한 번에 되돌아간다.
	const standing = await readFoliage(page);
	await execute(page, "tool.terrain");
	await stroke(page, [[0.5, 0.5], [0.52, 0.5]], 600);
	const lifted = await readFoliage(page);
	check(lifted.mark !== standing.mark && lifted.count === standing.count && lifted.gap < 0.01, `깎은 땅을 따라 붙는다 (${lifted.gap.toFixed(4)})`);
	checkEqual(await readUndoLabel(page), "terrainSculpt", "지형 붓질의 이름 그대로다");
	await execute(page, "undo");
	const lowered = await readFoliage(page);
	check(lowered.mark === standing.mark && lowered.gap < 0.01, "한 번 되돌리면 땅과 심은 것이 함께 돌아간다");
	await execute(page, "redo");
	checkEqual((await readFoliage(page)).mark, lifted.mark, "다시 해도 같다");
	await execute(page, "tool.foliage");

	// 종류의 값. (인스펙터의 칸, 놓을 때 한 칸)
	await clickElement(page, "[data-foliage-type='0']");
	const densityPoint = await page.evaluate(() => {
		const field = document.querySelector("[data-row=density] .numberField");
		field.scrollIntoView({ block: "center" });
		const rect = field.getBoundingClientRect();
		return [rect.left + rect.width / 2, rect.top + rect.height / 2];
	});
	await page.mouse.click(...densityPoint);
	await page.evaluate(() => document.activeElement.select());
	await page.keyboard.type("2.5");
	await page.keyboard.press("Enter");
	await settle(page);
	const readDensity = () => page.evaluate(() => window.sceneViewer.getDocument().readFoliageData(window.sceneViewer.getDocument().getData().objects.find((object) => object.foliage !== undefined).name).getType(0).density);
	checkNear(await readDensity(), 2.5, 1e-6, "밀도를 바꾼다");
	await execute(page, "undo");
	checkNear(await readDensity(), 5, 1e-6, "값도 되돌린다");

	// 종류 더하기와 빼기.
	const name = standing.name;
	const typeCount = standing.typeNameList.length;
	await execute(page, "addFoliageType", { name: name, preset: "poppy" });
	await waitForData(page, (value, count) => value.objects.some((object) => object.foliage !== undefined && object.foliage.types.length === count), typeCount + 1);
	checkEqual((await readFoliage(page)).typeNameList[typeCount], "poppy", "내장 종류를 더한다");
	const beforeRemove = await readFoliage(page);
	await execute(page, "removeFoliageType", { name: name, index: 0 });
	foliage = await readFoliage(page);
	checkEqual([foliage.typeNameList.length, foliage.drawnTypeCount, foliage.count].join(), [typeCount, typeCount, beforeRemove.count - beforeRemove.countList[0]].join(), "종류를 빼면 심은 것도 함께 빠진다");
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).mark, beforeRemove.mark, "뺀 종류와 심은 것이 돌아온다");

	// 모델 파일을 종류의 카드 위에 놓기.
	const foxBytes = await page.evaluate(async (path) => Array.from(new Uint8Array(await (await fetch("/" + path)).arrayBuffer())), FOX_PATH);
	await page.evaluate((bytes) => {
		const element = document.querySelector(".foliageTypes");
		element.scrollIntoView({ block: "center" });
		const rect = element.getBoundingClientRect();
		const dataTransfer = new DataTransfer();
		dataTransfer.items.add(new File([new Uint8Array(bytes)], "fox.glb"));
		window.dispatchEvent(new DragEvent("drop", { dataTransfer: dataTransfer, clientX: rect.left + 20, clientY: rect.top + 20, bubbles: true, cancelable: true }));
	}, foxBytes);
	await waitForData(page, (value) => value.objects.some((object) => object.foliage !== undefined && object.foliage.types.some((type) => type.levels.some((level) => level.model === "fox.glb"))));
	foliage = await readFoliage(page);
	checkEqual([foliage.typeNameList[typeCount + 1], (await readData(page)).objects.some((object) => object.model === "fox.glb")].join(), "fox,false", "놓은 모델이 새 종류가 되고 물체로는 더하지 않는다");
	await stroke(page, [[0.6, 0.6], [0.7, 0.62]]);
	check((await readFoliage(page)).countList[typeCount + 1] > 0, "놓은 모델을 바로 심는다");

	// 애셋 패널의 모델 카드를 화면을 지나 종류의 카드 위로 끌어다 놓기.
	const beforeDrag = await readFoliage(page);
	const objectCount = (await readData(page)).objects.length;
	const [cardPoint, typesPoint] = await page.evaluate(() => {
		document.querySelectorAll(".tabs .tab")[1].click();
		document.querySelector(".foliageTypes").scrollIntoView({ block: "center" });
		const rectList = [document.querySelector(".assetCard[data-id='model:fox.glb']"), document.querySelector(".foliageTypes")].map((element) => element.getBoundingClientRect());
		return rectList.map((rect) => [rect.left + 20, rect.top + 20]);
	});
	await page.mouse.move(...cardPoint);
	await page.mouse.down();
	await page.mouse.move(...await readPoint(page, 0.6, 0.6), { steps: 6 });
	await page.mouse.move(...typesPoint, { steps: 6 });
	await page.mouse.up();
	await page.waitForFunction((count) => window.sceneViewer.getDocument().getData().objects.find((entry) => entry.foliage !== undefined).foliage.types.length > count, {}, beforeDrag.drawnTypeCount);
	await settle(page);
	checkEqual([(await readFoliage(page)).typeNameList.length, (await readData(page)).objects.length].join(), [beforeDrag.typeNameList.length + 1, objectCount].join(), "애셋 패널의 모델도 종류가 되고 물체로는 더하지 않는다");
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).mark, beforeDrag.mark, "끌어다 놓은 종류도 한 번에 되돌린다");

	// 전체에 심기와 모두 지우기.
	await clickElement(page, "[data-foliage-type='4']");
	const beforeFill = await readFoliage(page);
	await execute(page, "fillFoliage", name);
	const filled = await readFoliage(page);
	check(filled.countList[4] > beforeFill.countList[4] + 100 && filled.gap < 0.01, `땅 전체에 심는다 (${filled.countList[4]})`);
	await execute(page, "clearFoliage", name);
	checkEqual((await readFoliage(page)).countList[4], 0, "고른 종류를 모두 지운다");
	await execute(page, "undo");
	await execute(page, "undo");
	checkEqual((await readFoliage(page)).mark, beforeFill.mark, "둘 다 되돌린다");

	// 저장한 파일로 다시 열기.
	const saved = await page.evaluate(async () => {
		window.downloadList.length = 0;
		window.sceneViewer.executeCommand("downloadScene");
		return Promise.all(window.downloadList.map(async ({ name: fileName, blob }) => [fileName, Array.from(new Uint8Array(await blob.arrayBuffer()))]));
	});
	const savedNameList = saved.map(([fileName]) => fileName);
	check(savedNameList.includes(made.foliage.file) && savedNameList.includes("conifer.glb") && savedNameList.includes("terrain.terrain"), "폴리지와 모델이 씬과 함께 나간다: " + savedNameList.join());
	checkEqual(await isDirty(page), false, "저장하면 고친 것이 없다");
	const savedFoliage = await readFoliage(page);
	const secondPage = await viewer.openViewer("?lang=en");
	await waitForStatus(secondPage, "Ready");
	await dropFiles(secondPage, [...saved.map(([fileName, bytes]) => [fileName, { bytes: bytes }]), ["fox.glb", { bytes: foxBytes }]]);
	await waitForData(secondPage, (value) => value.objects.some((object) => object.foliage !== undefined));
	checkEqual((await readFoliage(secondPage)).mark, savedFoliage.mark, "다시 열면 심은 것이 같다");
	checkEqual(JSON.stringify(await readData(secondPage)), JSON.stringify(await readData(page)), "다시 열면 같은 씬이다");
	checkEqual(await secondPage.evaluate(() => window.sceneViewer.getDocument().getMissingFileList().length), 0, "없는 파일이 없다");
	await secondPage.close();

	// 시작 틀, 폴더에 저장하기.
	await execute(page, "newFromTemplate", "terrain");
	await waitForData(page, (value) => value.objects.some((object) => object.foliage !== undefined && object.foliage.types.length === 6));
	const template = await readFoliage(page);
	check(template.count > 3000 && template.countList.every((count) => count > 0), `시작 틀에 심은 것이 있다 (${template.countList.join()})`);
	checkEqual([template.drawnTypeCount, template.gap < 0.01].join(), "6,true", "시작 틀의 종류가 짝이 맞고 땅에 붙어 있다");
	checkEqual(await isDirty(page), false, "시작 틀은 고친 것이 아니다");
	await page.evaluate(() => {
		window.folderWriteList = [];
		const createHandle = (handleName) => ({
			name: handleName, getDirectoryHandle: async (childName) => createHandle(childName), isSameEntry: async () => false,
			getFileHandle: async (fileName, options) => {
				if (options === undefined || options.create !== true) {
					throw new DOMException("no file", "NotFoundError"); // 빈 폴더.
				}
				return { name: fileName, createWritable: async () => ({ write: async (contents) => window.folderWriteList.push([fileName, contents.length]), close: async () => {} }) };
			},
		});
		window.showDirectoryPicker = async () => createHandle("valley");
		window.sceneViewer.executeCommand("save");
	});
	await page.waitForFunction(() => window.folderWriteList.some(([fileName]) => fileName.endsWith(".scene3d.json")) && !window.sceneViewer.getDocument().isDirty());
	const firstNameList = await page.evaluate(() => window.folderWriteList.map(([fileName]) => fileName));
	check(firstNameList.includes("foliage.foliage") && firstNameList.includes("conifer.glb") && firstNameList.includes("terrain.terrain"), "폴더에 폴리지와 모델까지 쓴다: " + firstNameList.join());
	await execute(page, "tool.foliage");
	await stroke(page, [[0.5, 0.75], [0.55, 0.75]]);
	checkEqual(await isDirty(page), true, "심으면 고친 것이 있다");
	await page.evaluate(() => {
		window.folderWriteList.length = 0;
		window.sceneViewer.executeCommand("save");
	});
	await page.waitForFunction(() => !window.sceneViewer.getDocument().isDirty());
	const secondNameList = await page.evaluate(() => window.folderWriteList.map(([fileName]) => fileName));
	check(secondNameList.includes("foliage.foliage") && !secondNameList.includes("terrain.terrain") && !secondNameList.includes("conifer.glb"), "두 번째부터는 바뀐 파일만 쓴다: " + secondNameList.join());

	// 앞에 열었던 씬이 쓰던 내장 파일도 새 씬을 저장할 때 나간다.
	await execute(page, "newFromTemplate", "studio");
	await waitForData(page, (value) => value.objects.every((object) => object.terrain === undefined));
	await page.keyboard.press("p");
	await page.waitForSelector("dialog[open] .terrainBody");
	await page.click("dialog .button.primary");
	await waitForData(page, (value) => value.objects.some((object) => object.foliage !== undefined));
	const nextNameList = await page.evaluate(() => {
		window.downloadList.length = 0;
		window.sceneViewer.executeCommand("downloadScene");
		return window.downloadList.map((entry) => entry.name);
	});
	check(["terrain-grass.webp", "conifer.glb", "foliage-daisy.webp"].every((fileName) => nextNameList.includes(fileName)), "앞 씬과 같은 내장 파일도 함께 나간다: " + nextNameList.join());

	// 깨진 폴리지 파일은 알리고 아무것도 더하지 않는다.
	const beforeBroken = await readFoliage(page);
	await dropFiles(page, [["broken.foliage", { bytes: [1, 2, 3, 4] }]]);
	await page.waitForFunction(() => Array.from(document.querySelectorAll(".toast.isError")).some((element) => element.textContent.includes("broken.foliage")));
	checkEqual((await readFoliage(page)).mark, beforeBroken.mark, "깨진 파일은 더하지 않는다");

	// 씬이 가리키는 폴리지가 깨졌으면 씬은 열고 알린다.
	const brokenPage = await viewer.openViewer("?lang=en", { isErrorExpected: true });
	await waitForStatus(brokenPage, "Ready");
	const brokenBytes = saved.find(([fileName]) => fileName === made.foliage.file)[1].slice(0, 40);
	await dropFiles(brokenPage, [...saved.map(([fileName, bytes]) => [fileName, { bytes: fileName === made.foliage.file ? brokenBytes : bytes }]), ["fox.glb", { bytes: foxBytes }]]);
	await brokenPage.waitForFunction((fileName) => Array.from(document.querySelectorAll(".toast.isError, .statusText")).some((element) => element.textContent.includes(fileName)), { timeout: 30000 }, made.foliage.file);
	await brokenPage.close();
	checkEqual(viewer.readErrors(), "", "페이지 오류");
}
finally {
	await viewer.close();
}
finish("씬 에디터의 폴리지");
