//==============================================================================
// 시험: 씬 에디터가 고친 것과 저장해 둔 파일을 잃지 않는지 헤드리스 크롬으로 본다.
// - 다른 씬의 같은 이름 파일, 처음 값으로, 쓰는 사이 고친 것, 지은 프리팹, 폴더 덮어쓰기, 끄는 중의 단축키와 늦게 온 고치기, 옮기지 못한 고치기.
// - 고르는 창은 브라우저 안의 파일 자리(OPFS)로 바꿔, 진짜 손잡이로 읽고 쓴다.
//==============================================================================
import fs from "node:fs";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { execute, pressKeys, settle, startViewer, waitForStatus } from "./sceneviewerpage.mjs";

const virtualFileTable = {};
const viewer = await startViewer(virtualFileTable);
if (viewer.isSoftwareRenderer) { // 화소를 보지 않는 시험이라, GPU 가 없는 기계에서는 시작 틀을 가볍게 바꿔 준다. (그대로면 한 프레임이 몇 초다)
	const viewerText = fs.readFileSync(new URL("../../tools/sceneviewer/sceneviewer.html", import.meta.url), "utf8");
	virtualFileTable["/tools/sceneviewer/sceneviewer.html"] = viewerText
		.replace(/("resolution": )(?:4096|2048)\b/g, (text, keyText) => keyText + "256")
		.replace(/("sampleCount": )[248]\b/g, (text, keyText) => keyText + "0")
		.replace(/("(?:ambientOcclusion|fxaa|bloom)": \{(?:\s|\\n)*"isEnabled": )true/g, (text, keyText) => keyText + "false");
}

//==============================================================================
// 시작 틀 하나를 연 페이지.
//==============================================================================
async function openTemplate(id, options = {}) {
	const page = await viewer.openViewer("?lang=en", { viewport: { width: 1200, height: 800, deviceScaleFactor: viewer.isSoftwareRenderer ? 0.5 : 1 }, ...options }); // 화소를 보지 않는 시험이라, GPU 가 없는 기계에서는 작게 그린다.
	await waitForStatus(page, "Ready");
	await page.evaluate(() => {
		window.pickList = [];
		window.showDirectoryPicker = async () => {
			const folderName = window.folderName; // 기다리는 사이 시험이 다음 이름으로 바꿔도 부른 때의 폴더다.
			window.pickList.push("directory");
			return (await navigator.storage.getDirectory()).getDirectoryHandle(folderName, { create: true });
		};
		window.showSaveFilePicker = async () => {
			const fileName = window.fileName;
			window.pickList.push("file");
			return (await navigator.storage.getDirectory()).getFileHandle(fileName, { create: true });
		};
		window.readFolder = async (name) => {
			const root = await navigator.storage.getDirectory();
			const table = {};
			for await (const [fileName, handle] of (name !== "" ? await root.getDirectoryHandle(name) : root).entries()) {
				if (handle.kind === "file") {
					table[fileName] = new Uint8Array(await (await handle.getFile()).arrayBuffer());
				}
			}
			return table;
		};
		window.readNames = (bytes) => JSON.parse(new TextDecoder().decode(bytes)).objects.map((object) => object.name).join();
		window.isSame = (a, b) => a.length === b.length && a.every((value, index) => value === b[index]);
		window.addBox = (name, x = 0) => {
			const sceneDocument = window.sceneViewer.getDocument();
			const data = sceneDocument.getData();
			sceneDocument.change("add", { ...data, objects: [...data.objects, { name: name, mesh: { type: "box" }, position: [x, 0.5, 0], material: data.objects.find((object) => object.material !== undefined).material }] });
		};
		// 그렇게 될 때까지 기다린다. (GPU 가 없는 기계는 한 프레임이 몇 초라, 정한 시간을 쉬는 것으로는 차례가 지켜지지 않는다)
		window.waitUntil = async (predicate) => {
			const deadline = performance.now() + 600000;
			while (!predicate()) {
				if (performance.now() > deadline) {
					throw new Error("기다린 것이 되지 않는다: " + predicate);
				}
				await new Promise((resolve) => setTimeout(resolve, 20));
			}
		};
		window.pressButton = async (text) => {
			const deadline = performance.now() + 600000;
			let dialog = document.querySelector("dialog[open]");
			while (dialog === null && performance.now() < deadline) {
				await new Promise((resolve) => setTimeout(resolve, 20));
				dialog = document.querySelector("dialog[open]");
			}
			const dialogText = dialog.innerText;
			Array.from(dialog.querySelectorAll("button")).find((button) => button.textContent === text).click();
			return dialogText;
		};
	});
	await page.evaluate((name) => window.sceneViewer.executeCommand("newFromTemplate", name), id);
	await settle(page);
	return page;
}

const readState = (page) => page.evaluate(() => {
	const sceneDocument = window.sceneViewer.getDocument();
	return { names: sceneDocument.getData().objects.map((object) => object.name).join(), isDirty: sceneDocument.isDirty(), undo: sceneDocument.getUndoLabel() };
});

try {
	//==============================================================================
	// 1. 앞 씬의 같은 이름 파일로 채우지 않는다. 남의 파일을 덮을 때는 묻는다.
	//==============================================================================
	let page = await openTemplate("terrain");
	const saved = await page.evaluate(async () => {
		window.folderName = "first";
		await window.sceneViewer.executeCommand("saveFolder");
		const first = await window.readFolder("first");
		// 이름은 같고 높이가 다른 두 번째 씬.
		const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle("second", { create: true });
		window.secondTable = {};
		for (const [fileName, bytes] of Object.entries(first)) {
			const copied = bytes.slice();
			if (fileName === "terrain.terrain") {
				for (let index = 200; index < 5000; ++index) {
					copied[index] ^= 1;
				}
			}
			const secondName = fileName.replace("first.", "second.");
			window.secondTable[secondName] = copied;
			const writable = await (await directory.getFileHandle(secondName, { create: true })).createWritable();
			await writable.write(copied);
			await writable.close();
		}
		return Object.keys(first);
	});
	check(saved.includes("terrain.terrain") && saved.includes("first.scene3d.json"), "폴더에 저장한다: " + saved.join());
	const opened = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		await window.sceneViewer.openFiles(new Map([["second.scene3d.json", new File([window.secondTable["second.scene3d.json"]], "second.scene3d.json")]]));
		const missing = sceneDocument.getMissingFileList().join();
		const heldBytes = sceneDocument.getFileBytes("terrain.terrain");
		await window.sceneViewer.openFiles(new Map(Object.entries(window.secondTable).filter(([fileName]) => !fileName.endsWith(".json")).map(([fileName, bytes]) => [fileName, new File([bytes], fileName)])));
		await sceneDocument.waitUntilIdle();
		return { missing: missing, isHeld: heldBytes !== null, missingAfter: sceneDocument.getMissingFileList().length, isSecond: window.isSame(sceneDocument.getFileBytes("terrain.terrain"), window.secondTable["terrain.terrain"]) };
	});
	check(opened.missing.includes("terrain.terrain") && !opened.isHeld, "앞 씬의 지형으로 채우지 않고 없다고 알린다: " + opened.missing);
	check(opened.missingAfter === 0 && opened.isSecond, "뒤에 준 파일로 채운다");
	const overwritten = await page.evaluate(async () => {
		// 읽은 폴더에 저장할 때는 묻지 않는다.
		window.folderName = "second";
		await window.sceneViewer.executeCommand("saveFolder");
		const isAskedAtHome = document.querySelector("dialog[open]") !== null;
		// 다른 씬이 든 폴더에는 묻는다.
		const before = await window.readFolder("first");
		window.folderName = "first";
		let savePromise = window.sceneViewer.executeCommand("saveFolder");
		const text = await window.pressButton("Cancel");
		await savePromise;
		const after = await window.readFolder("first");
		const isKept = window.isSame(before["terrain.terrain"], after["terrain.terrain"]);
		// 다른 폴더를 고른다.
		const pickCount = window.pickList.length;
		savePromise = window.sceneViewer.executeCommand("saveFolder");
		await window.waitUntil(() => window.pickList.length > pickCount);
		window.folderName = "third";
		await window.pressButton("Choose Another Folder");
		await savePromise;
		const third = Object.keys(await window.readFolder("third"));
		// 덮는다. 한 번 저장한 폴더에는 다시 묻지 않는다.
		window.folderName = "first";
		savePromise = window.sceneViewer.executeCommand("saveFolder");
		await window.pressButton("Replace");
		await savePromise;
		const isReplaced = window.isSame((await window.readFolder("first"))["terrain.terrain"], window.secondTable["terrain.terrain"]);
		await window.sceneViewer.executeCommand("saveFolder");
		return { isAskedAtHome: isAskedAtHome, text: text, isKept: isKept, third: third, isReplaced: isReplaced, isAskedAgain: document.querySelector("dialog[open]") !== null };
	});
	check(!overwritten.isAskedAtHome, "연 폴더에 다시 저장할 때는 묻지 않는다");
	check(overwritten.text.includes("terrain.terrain") && !overwritten.text.includes("conifer.glb") && overwritten.isKept, "덮게 되는 파일만 보이고, 그만두면 그대로다: " + overwritten.text);
	check(overwritten.third.includes("terrain.terrain") && overwritten.isReplaced && !overwritten.isAskedAgain, "다른 폴더에 쓰거나 덮는다");
	await page.close();

	//==============================================================================
	// 2. 처음 값으로. (고친 것이 있으면 묻고, 저장한 자리를 잊는다)
	//==============================================================================
	page = await openTemplate("studio");
	const reset = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		window.addBox("saved");
		window.fileName = "reset.scene3d.json";
		await window.sceneViewer.executeCommand("save");
		window.addBox("unsaved");
		const resetPromise = window.sceneViewer.executeCommand("resetScene");
		await window.pressButton("Cancel");
		await resetPromise;
		const kept = sceneDocument.getData().objects.length;
		const secondPromise = window.sceneViewer.executeCommand("resetScene");
		await window.pressButton("Don't Save");
		await secondPromise;
		await new Promise((resolve) => setTimeout(resolve, 300));
		const objectCount = sceneDocument.getData().objects.length;
		window.pickList.length = 0;
		window.fileName = "other.scene3d.json";
		await window.sceneViewer.executeCommand("save");
		return { kept: kept, objectCount: objectCount, pick: window.pickList.join(), names: window.readNames((await window.readFolder(""))["reset.scene3d.json"]) };
	});
	checkEqual([reset.kept, reset.objectCount, reset.pick, reset.names].join("|"), "3|1|file|floor,saved", "처음 값으로 되돌려도 저장해 둔 파일은 그대로다");

	//==============================================================================
	// 3. 쓰는 사이 고친 것은 저장하지 않은 것이다. 이어 누른 저장은 앞의 것이 끝난 뒤에 쓴다.
	//==============================================================================
	const during = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		const createWritable = FileSystemFileHandle.prototype.createWritable;
		let delay = 400;
		let isWriting = false;
		FileSystemFileHandle.prototype.createWritable = async function (...parameters) {
			const waited = delay;
			delay = 0;
			isWriting = waited > 0 || isWriting;
			await new Promise((resolve) => setTimeout(resolve, waited));
			return createWritable.apply(this, parameters);
		};
		window.addBox("one");
		const firstPromise = window.sceneViewer.executeCommand("save");
		await window.waitUntil(() => isWriting);
		window.addBox("two");
		await firstPromise;
		const state = { isDirty: sceneDocument.isDirty(), names: window.readNames((await window.readFolder(""))["other.scene3d.json"]) };
		delay = 400;
		isWriting = false;
		const slowPromise = window.sceneViewer.executeCommand("save");
		await window.waitUntil(() => isWriting);
		window.addBox("three");
		await Promise.all([slowPromise, window.sceneViewer.executeCommand("save")]);
		FileSystemFileHandle.prototype.createWritable = createWritable;
		return { ...state, isDirtyLast: sceneDocument.isDirty(), namesLast: window.readNames((await window.readFolder(""))["other.scene3d.json"]) };
	});
	checkEqual([during.isDirty, during.names].join("|"), "true|floor,one", "쓰는 사이 고친 것이 있다");
	checkEqual([during.isDirtyLast, during.namesLast].join("|"), "false|floor,one,two,three", "마지막 저장이 남는다");

	//==============================================================================
	// 4. 다른 씬을 열며 저장하면 지은 프리팹도 나간다. 놓은 것을 지운 프리팹이 쓰는 파일도 나간다.
	//==============================================================================
	const leaving = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		window.addBox("house");
		sceneDocument.setSelection(["object:house"]);
		await window.sceneViewer.executeCommand("createPrefab");
		window.folderName = "leaving";
		const openPromise = window.sceneViewer.executeCommand("newFromTemplate", "studio");
		await window.pressButton("Save");
		await openPromise;
		return Object.keys(await window.readFolder("leaving")).sort().join();
	});
	checkEqual(leaving, "house.scene3d.json,other.scene3d.json", "프리팹 파일도 함께 쓴다");
	await page.close();
	page = await openTemplate("terrain");
	const removed = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		sceneDocument.setSelection(["object:terrain"]);
		await window.sceneViewer.executeCommand("createPrefab");
		await sceneDocument.waitUntilIdle();
		sceneDocument.setSelection(["object:terrain"]);
		await window.sceneViewer.executeCommand("delete");
		window.folderName = "removed";
		await window.sceneViewer.executeCommand("saveFolder");
		return Object.keys(await window.readFolder("removed"));
	});
	check(["terrain.scene3d.json", "terrain.terrain", "foliage.foliage", "conifer.glb"].every((name) => removed.includes(name)), "지운 프리팹이 쓰는 파일도 쓴다: " + removed.join());

	//==============================================================================
	// 5. 붓질 중에는 되돌리기 단축키를 받지 않고, 밖에서 되돌리면 붓질이 끝난다.
	//==============================================================================
	await page.evaluate(async () => {
		let isOpened = false;
		const openPromise = window.sceneViewer.executeCommand("newFromTemplate", "terrain").then(() => {
			isOpened = true;
		});
		await window.waitUntil(() => isOpened || document.querySelector("dialog[open]") !== null);
		if (!isOpened) {
			await window.pressButton("Don't Save");
		}
		await openPromise;
	});
	await settle(page);
	const viewportBox = await page.evaluate(() => {
		const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
		return { x: rect.left, y: rect.top, width: rect.width, height: rect.height };
	});
	const at = (x, y) => [viewportBox.x + viewportBox.width * x, viewportBox.y + viewportBox.height * y];
	const readFoliage = () => page.evaluate(() => {
		const sceneDocument = window.sceneViewer.getDocument();
		const name = sceneDocument.getData().objects.find((object) => object.foliage !== undefined).name;
		return { count: sceneDocument.readFoliageData(name).getInstanceCount(), isDirty: sceneDocument.isDirty(), undo: sceneDocument.getUndoLabel() };
	});
	for (const brush of ["plant", "single"]) {
		await page.evaluate((name) => {
			const sceneDocument = window.sceneViewer.getDocument();
			sceneDocument.setSelection(["object:" + sceneDocument.getData().objects.find((object) => object.foliage !== undefined).name]);
			window.sceneViewer.executeCommand("tool.foliage");
			window.sceneViewer.getViewport().getTool("foliage").setSettings({ brush: name });
		}, brush);
		await settle(page);
		const startCount = (await readFoliage()).count;
		const stroke = async (interrupt) => {
			await page.mouse.move(...at(0.4, 0.6));
			await page.mouse.down();
			await page.mouse.move(...at(0.48, 0.62), { steps: 6 });
			await interrupt();
			await page.mouse.move(...at(0.6, 0.66), { steps: 6 });
			await settle(page);
			await page.mouse.up();
			await settle(page);
			return readFoliage();
		};
		const keyed = await stroke(() => pressKeys(page, "Control", "KeyZ"));
		check(keyed.count > startCount && keyed.isDirty && keyed.undo === "foliagePlant", `${brush}: 단축키를 받지 않고 끝까지 칠한다: ${JSON.stringify(keyed)}`);
		await execute(page, "undo");
		checkEqual((await readFoliage()).count, startCount, `${brush}: 한 번에 되돌린다`);
		const interrupted = await stroke(() => page.evaluate(() => window.sceneViewer.getDocument().undo()));
		checkEqual([interrupted.count, interrupted.isDirty].join(), startCount + ",false", `${brush}: 밖에서 되돌린 뒤에는 심지 않는다`);
	}
	await page.close();

	//==============================================================================
	// 6. 손잡이로 끄는 중의 단축키와 늦게 온 고치기.
	//==============================================================================
	page = await openTemplate("studio");
	await page.evaluate(async () => {
		window.addBox("box");
		window.addBox("other", 3);
		await window.sceneViewer.getDocument().waitUntilIdle();
		window.sceneViewer.getDocument().setSelection(["object:box"]);
		window.sceneViewer.executeCommand("tool.move");
		window.sceneViewer.executeCommand("frameSelection");
	});
	await settle(page);
	const readBox = () => page.evaluate(() => window.sceneViewer.getDocument().getData().objects.find((object) => object.name === "box").position.join());
	const startPosition = await readBox();
	const dragBox = async (interrupt) => {
		const center = await page.evaluate(() => {
			const rect = document.querySelector(".sceneViewport").getBoundingClientRect();
			return [rect.left + rect.width / 2, rect.top + rect.height / 2];
		});
		await page.mouse.move(...center);
		await page.mouse.down();
		await page.mouse.move(center[0] + 40, center[1] - 20, { steps: 5 });
		await settle(page);
		await interrupt();
		const middle = await readBox();
		await page.mouse.move(center[0] + 90, center[1] - 30, { steps: 5 });
		await settle(page);
		await page.mouse.up();
		await settle(page);
		return middle;
	};
	for (const code of ["KeyZ", "KeyG", "KeyD", "Backspace"]) {
		await dragBox(() => pressKeys(page, "Control", code));
		const state = await readState(page);
		checkEqual([state.names, state.undo].join("|"), "floor,box,other|tool.move", `끄는 중의 Ctrl+${code} 를 받지 않는다`);
		check(await readBox() !== startPosition, "끈 자리에 남는다");
		await execute(page, "undo");
		await page.evaluate(() => window.sceneViewer.executeCommand("frameSelection"));
		await settle(page);
		checkEqual(await readBox(), startPosition, "한 번에 되돌린다");
	}
	const middlePosition = await dragBox(() => page.evaluate(() => window.addBox("late", -3)));
	let state = await readState(page);
	checkEqual([state.names, state.undo, await readBox()].join("|"), `floor,box,other,late|add|${middlePosition}`, "늦게 온 고치기가 남고 끌던 것도 그 자리에 남는다");
	await execute(page, "undo");
	state = await readState(page);
	checkEqual([state.names, state.undo].join("|"), "floor,box,other|tool.move", "끌던 것도 되돌리기 한 칸이다");
	await page.close();

	//==============================================================================
	// 7. 파일이 없는 물체에 충돌이 있어도 연다. (저장하면 적힌 칸은 그대로)
	//==============================================================================
	page = await openTemplate("studio");
	const missing = await page.evaluate(async () => {
		const data = { kind: "scene3d", version: 1, objects: [{ name: "tree", model: "tree.glb", collider: { type: "convexHull" } }, { name: "land", terrain: { file: "land.terrain" }, collider: {} }] };
		await window.sceneViewer.openFiles(new Map([["missing.scene3d.json", new File([JSON.stringify(data)], "missing.scene3d.json")]]));
		const sceneDocument = window.sceneViewer.getDocument();
		return { missing: sceneDocument.getMissingFileList().join(), objects: JSON.stringify(JSON.parse(sceneDocument.toText()).objects), expected: JSON.stringify(data.objects) };
	});
	checkEqual(missing.missing, "tree.glb,land.terrain", "없는 파일을 알린다");
	checkEqual(missing.objects, missing.expected, "적힌 충돌은 그대로다");

	//==============================================================================
	// 8. 물체의 이름이 바뀌거나 없어지면 카메라가 맞추는 이름도 따른다.
	//==============================================================================
	const fit = await page.evaluate(async () => {
		const SceneEdits = await import("/tools/sceneviewer/sceneedits.js");
		const { SceneLayout } = await import("/tools/sceneviewer/scenedata.js");
		const createData = (fitName) => ({ objects: [{ name: "group" }, { name: "part", parent: "group" }, { name: "house", prefab: "house.scene3d.json" }], cameras: [{ name: "main", fit: { object: fitName, margin: 1.2 } }] });
		const readFit = (data) => JSON.stringify(data.cameras[0].fit);
		const createLayout = (data) => {
			const layout = new SceneLayout();
			layout.setData(data);
			return layout;
		};
		const [group, inner] = [createData("group"), createData("house/door")];
		return [
			readFit(SceneEdits.rename(inner, "object:house", "home").data), readFit(SceneEdits.rename(inner, "object:group", "home").data),
			readFit(SceneEdits.remove(inner, createLayout(inner), ["object:house"]).data), readFit(SceneEdits.ungroup(group, createLayout(group), ["group"]).data),
		].join("|");
	});
	checkEqual(fit, `{"object":"home/door","margin":1.2}|{"object":"house/door","margin":1.2}|{"margin":1.2}|{"margin":1.2}`, "이름을 바꾸고, 지우고, 묶음을 푼다");
	await page.close();

	//==============================================================================
	// 9. 읽지 못한 모델을 넣고 이어 고친 것은 남는다.
	//==============================================================================
	page = await openTemplate("studio", { isErrorExpected: true });
	const recovered = await page.evaluate(async () => {
		const sceneDocument = window.sceneViewer.getDocument();
		window.addBox("box");
		await sceneDocument.waitUntilIdle();
		const move = async (x, isWaited) => {
			const data = sceneDocument.getData();
			sceneDocument.change("tool.move", { ...data, objects: data.objects.map((object) => object.name === "box" ? { ...object, position: [x, 0, 0] } : object) });
			if (isWaited) {
				await sceneDocument.waitUntilIdle();
				await sceneDocument.waitUntilIdle();
			}
		};
		sceneDocument.addFile("broken.glb", new Uint8Array(40).fill(7));
		const data = sceneDocument.getData();
		sceneDocument.change("add", { ...data, objects: [...data.objects, { name: "broken", model: "broken.glb" }, { name: "child", parent: "broken" }] });
		await move(3, true);
		const readBox = () => sceneDocument.getData().objects.map((object) => object.name + (object.name === "box" ? object.position[0] : "")).join();
		const resultList = [readBox()];
		await move(5, true);
		resultList.push(readBox(), sceneDocument.getScene().findObject("box").getSettings().position[0]);
		sceneDocument.undo();
		sceneDocument.undo();
		await sceneDocument.waitUntilIdle();
		resultList.push(readBox());
		return resultList.join("|");
	});
	checkEqual(recovered, "floor,box3|floor,box5|5|floor,box0", "실패한 고치기만 물린다");
	await page.close();

	//==============================================================================
	// 10. 인스펙터. (여럿을 함께 돌려도 각이 튀지 않고, 크기는 0 을 지나가도 비율이 남고, 적던 글이 있으면 떠날 때 묻는다)
	//==============================================================================
	page = await openTemplate("studio");
	await page.evaluate(() => {
		window.addBox("a", -3);
		window.addBox("b", 3);
		const sceneDocument = window.sceneViewer.getDocument();
		const data = sceneDocument.getData();
		sceneDocument.change("scale", { ...data, objects: data.objects.map((object) => object.name === "a" ? { ...object, scale: [1, 2, 3] } : object) });
	});
	const select = async (nameList) => {
		await page.evaluate((list) => window.sceneViewer.getDocument().setSelection(list.map((name) => "object:" + name)), nameList);
		await settle(page);
	};
	const readCenter = async (label) => {
		const input = await page.waitForSelector(`.inspectorPanel input[aria-label="${label}"]`);
		await input.evaluate((element) => element.scrollIntoView({ block: "center" }));
		const box = await input.boundingBox();
		return [box.x + box.width / 2, box.y + box.height / 2];
	};
	const dragField = async (label, distanceList) => {
		const [x, y] = await readCenter(label);
		await page.mouse.move(x, y);
		await page.mouse.down();
		for (const distance of distanceList) {
			await page.mouse.move(x + distance, y, { steps: 10 });
		}
		await page.mouse.up();
		await settle(page);
	};
	const readKey = (name, key) => page.evaluate((objectName, keyName) => window.sceneViewer.getDocument().getData().objects.find((object) => object.name === objectName)[keyName], name, key);
	await select(["a", "b"]);
	await dragField("Rotation Y", [240]);
	const rotationList = [await readKey("a", "rotation"), await readKey("b", "rotation")];
	check(rotationList.every((rotation) => Math.abs(Math.abs(rotation[1]) - Math.sin(Math.PI / 3)) < 0.00001 && Math.abs(Math.abs(rotation[3]) - 0.5) < 0.00001), "함께 고른 둘 다 120 도 돈다: " + JSON.stringify(rotationList));
	await select(["a"]);
	await dragField("Scale X", [-100, 100]);
	checkEqual((await readKey("a", "scale")).join(), "2,4,6", "크기가 0 을 지나가도 비율이 남는다");
	await page.evaluate(() => window.sceneViewer.getDocument().markSaved());
	await page.mouse.click(...await readCenter("Tag"));
	await page.keyboard.type("enemy");
	const isAsked = await page.evaluate(() => {
		const unloadEvent = new Event("beforeunload", { cancelable: true });
		window.dispatchEvent(unloadEvent);
		return unloadEvent.defaultPrevented;
	});
	check(isAsked && await readKey("a", "tag") === "enemy", "적던 글이 있으면 떠날 때 묻는다");
	await page.close();
	checkEqual(viewer.readErrors(), "", "페이지 오류");
}
finally {
	await viewer.close();
}
finish("씬 에디터가 고친 것과 파일을 잃지 않기");
