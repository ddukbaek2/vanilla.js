//==============================================================================
// 그림 풀림 묻기와 기다리기 시험. (node tests/resource/imageassetready.test.mjs)
// - ImageAsset.isImageReady, waitForImageReady, addImageReadyHandler 를 본다.
//   이미 풀렸으면 바로 끝나고, 읽는 중이면 끝날 때, 실패하거나 읽기 전이면 실패로 끝나는지.
//   기다리는 동안 다시 읽거나 내리면 실패로 끝나는지, AssetLoader 가 넣은 그림은 받기 전에 기다려도 그 받기를 기다리는지.
// - node 에는 그림 요소가 없어 PNG 머리만 읽는 가짜 그림 요소와 가짜 fetch 를 둔다. (진짜 브라우저는 tests/resource/imageassetreadychrome.test.mjs)
// - 러스트 판 짝: src/resource/imageasset.rs 의 시험. (같은 경우)
//==============================================================================
const System = globalThis;
import { check, checkEqual, finish } from "../testcheck.mjs";

// PNG 머리. (8 바이트 서명과 IHDR 의 가로, 세로)
function createPngHeader(width, height) {
	const bytes = new System.Uint8Array(24);
	bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
	const dataView = new System.DataView(bytes.buffer);
	dataView.setUint32(16, width);
	dataView.setUint32(20, height);
	return bytes;
}

// blob: 주소마다 Blob. (가짜 그림 요소가 주소로 바이트를 찾는다)
const blobTable = new System.Map();
let objectUrlCount = 0;
System.URL.createObjectURL = (blob) => {
	objectUrlCount += 1;
	const objectUrl = "blob:test/" + objectUrlCount;
	blobTable.set(objectUrl, blob);
	return objectUrl;
};
System.URL.revokeObjectURL = () => {
};

// 가짜 그림 요소. (src 를 넣으면 다음 틱에 PNG 머리를 읽어 onload, 아니면 onerror)
class FakeImage {
	width = 0;
	height = 0;
	onload = null;
	onerror = null;
	#source = "";

	get src() {
		return this.#source;
	}

	set src(source) {
		this.#source = source;
		const blob = blobTable.get(source);
		const readBytes = async () => {
			const bytes = blob ? new System.Uint8Array(await blob.arrayBuffer()) : new System.Uint8Array(0);
			await new System.Promise((resolve) => {
				System.setTimeout(resolve, 1);
			});
			const isPng = bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
			if (isPng) {
				const dataView = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
				this.width = dataView.getUint32(16);
				this.height = dataView.getUint32(20);
				this.onload();
			}
			else {
				this.onerror();
			}
		};
		readBytes();
	}
}
System.window = System.window || {};
System.window.Image = FakeImage;

// 가짜 받기. (표에 있는 경로만 200, 나머지는 404)
const fileTable = new System.Map([["good.png", createPngHeader(8, 4)], ["other.png", createPngHeader(2, 2)], ["broken.png", new System.Uint8Array([1, 2, 3, 4])]]);
System.fetch = async (assetPath) => {
	const bytes = fileTable.get(assetPath);
	if (bytes === undefined) {
		return new System.Response(null, { status: 404 });
	}
	return new System.Response(bytes, { status: 200 });
};

const { ImageAsset, AssetLoader } = await import("../../import.js");

// 처음 부를 때 일어난 일 모으기. (그 자리에서 불렸는지 보려고)
function createHandlerLog() {
	const handlerLog = { callList: [] };
	handlerLog.handler = (image) => {
		handlerLog.callList.push(image);
	};
	return handlerLog;
}

// 읽기 전: 거짓이고, 기다리면 바로 거부, 함수는 그 자리에서 null.
{
	const imageAsset = new ImageAsset();
	checkEqual(imageAsset.isImageReady(), false, "읽기 전에는 거짓");
	const handlerLog = createHandlerLog();
	imageAsset.addImageReadyHandler(handlerLog.handler);
	checkEqual(handlerLog.callList.length, 1, "읽기 전에 넣은 함수는 그 자리에서 불림");
	checkEqual(handlerLog.callList[0], null, "읽기 전에 넣은 함수는 null");
	let rejectedError = null;
	await imageAsset.waitForImageReady().catch((error) => {
		rejectedError = error;
	});
	check(rejectedError instanceof System.Error, "읽기 전에 기다리면 거부");
}

// 읽는 중: 거짓이고, 다 읽으면 기다린 것이 모두 그림 요소로 끝난다.
{
	const imageAsset = new ImageAsset();
	const loadPromise = imageAsset.load("good.png");
	checkEqual(imageAsset.isImageReady(), false, "읽는 중에는 거짓");
	const handlerLog = createHandlerLog();
	imageAsset.addImageReadyHandler(handlerLog.handler);
	checkEqual(handlerLog.callList.length, 0, "읽는 중에 넣은 함수는 아직 불리지 않음");
	const waitPromise = imageAsset.waitForImageReady();
	await loadPromise;
	const waitedImage = await waitPromise;
	checkEqual(imageAsset.isImageReady(), true, "다 읽으면 참");
	checkEqual(waitedImage, imageAsset.getImage(), "기다림은 getImage 의 그림 요소로 풀림");
	checkEqual(waitedImage.width, 8, "풀린 그림의 가로");
	checkEqual(handlerLog.callList.length, 1, "읽는 중에 넣은 함수는 한 번 불림");
	checkEqual(handlerLog.callList[0], imageAsset.getImage(), "함수는 그림 요소를 받음");

	// 이미 풀렸으면 함수는 그 자리에서, 기다림은 바로 풀린다.
	const readyHandlerLog = createHandlerLog();
	imageAsset.addImageReadyHandler(readyHandlerLog.handler);
	checkEqual(readyHandlerLog.callList.length, 1, "풀린 뒤 넣은 함수는 그 자리에서 불림");
	checkEqual(readyHandlerLog.callList[0], imageAsset.getImage(), "풀린 뒤 넣은 함수는 그림 요소를 받음");
	checkEqual(await imageAsset.waitForImageReady(), imageAsset.getImage(), "풀린 뒤 기다리면 바로 풀림");

	// 함수가 던져도 다른 함수와 엔진은 이어 간다.
	const originalConsoleError = console.error;
	let consoleErrorCount = 0;
	console.error = () => {
		consoleErrorCount += 1;
	};
	imageAsset.addImageReadyHandler(() => {
		throw new System.Error("handler error");
	});
	console.error = originalConsoleError;
	checkEqual(consoleErrorCount, 1, "함수가 던진 예외는 console.error 로 찍음");

	// 내리면 거짓이고, 기다리면 거부.
	imageAsset.unload();
	checkEqual(imageAsset.isImageReady(), false, "내린 뒤에는 거짓");
	let isRejected = false;
	await imageAsset.waitForImageReady().catch(() => {
		isRejected = true;
	});
	check(isRejected, "내린 뒤 기다리면 거부");
}

// 받기 실패와 풀기 실패: 기다림은 그 까닭으로 거부, 함수는 null.
for (const assetPath of ["missing.png", "broken.png"]) {
	const imageAsset = new ImageAsset();
	const loadPromise = imageAsset.load(assetPath);
	const handlerLog = createHandlerLog();
	imageAsset.addImageReadyHandler(handlerLog.handler);
	const waitPromise = imageAsset.waitForImageReady();
	let loadError = null;
	await loadPromise.catch((error) => {
		loadError = error;
	});
	let waitError = null;
	await waitPromise.catch((error) => {
		waitError = error;
	});
	check(loadError !== null, assetPath + ": 읽기 실패");
	checkEqual(waitError, loadError, assetPath + ": 기다림은 읽기 실패 까닭으로 거부");
	checkEqual(handlerLog.callList.length, 1, assetPath + ": 함수는 한 번 불림");
	checkEqual(handlerLog.callList[0], null, assetPath + ": 실패면 null");
	checkEqual(imageAsset.isImageReady(), false, assetPath + ": 실패하면 거짓");
	let lateError = null;
	await imageAsset.waitForImageReady().catch((error) => {
		lateError = error;
	});
	checkEqual(lateError, loadError, assetPath + ": 실패 뒤 기다려도 같은 까닭으로 거부");
}

// 기다리는 동안 다시 읽거나 내리면 그 기다림은 실패로 끝난다. (HTMLImageElement.decode 가 src 를 바꾸면 거부되는 것과 같다)
{
	const imageAsset = new ImageAsset();
	const firstLoadPromise = imageAsset.loadFromBytes("good.png", createPngHeader(8, 4));
	const firstHandlerLog = createHandlerLog();
	imageAsset.addImageReadyHandler(firstHandlerLog.handler);
	const secondLoadPromise = imageAsset.loadFromBytes("other.png", createPngHeader(2, 2));
	checkEqual(firstHandlerLog.callList.length, 1, "다시 읽으면 앞 기다림은 그 자리에서 끝남");
	checkEqual(firstHandlerLog.callList[0], null, "다시 읽으면 앞 기다림은 null");
	const secondWaitPromise = imageAsset.waitForImageReady();
	await firstLoadPromise;
	checkEqual(imageAsset.isImageReady(), false, "앞 읽기가 끝나도 새 읽기 중이면 거짓");
	await secondLoadPromise;
	const secondImage = await secondWaitPromise;
	checkEqual(secondImage.width, 2, "새 읽기를 기다린 것은 새 그림으로 풀림");
	checkEqual(imageAsset.isImageReady(), true, "새 읽기가 끝나면 참");

	const thirdLoadPromise = imageAsset.loadFromBytes("good.png", createPngHeader(8, 4));
	const thirdWaitPromise = imageAsset.waitForImageReady();
	imageAsset.unload();
	let isThirdRejected = false;
	await thirdWaitPromise.catch(() => {
		isThirdRejected = true;
	});
	check(isThirdRejected, "기다리는 동안 내리면 거부");
	await thirdLoadPromise;
}

// AssetLoader 가 넣은 그림은 받기 전에 기다려도 그 받기를 기다린다.
{
	const assetLoader = new AssetLoader();
	const goodImageAsset = assetLoader.addImage("good.png");
	const missingImageAsset = assetLoader.addImage("missing.png");
	checkEqual(goodImageAsset.isImageReady(), false, "받기 전에는 거짓");
	const goodHandlerLog = createHandlerLog();
	goodImageAsset.addImageReadyHandler(goodHandlerLog.handler);
	checkEqual(goodHandlerLog.callList.length, 0, "받기 전에 넣은 함수는 받을 때까지 기다림");
	const goodWaitPromise = goodImageAsset.waitForImageReady();
	const missingHandlerLog = createHandlerLog();
	missingImageAsset.addImageReadyHandler(missingHandlerLog.handler);
	const originalConsoleError = console.error;
	console.error = () => {
	};
	await assetLoader.load();
	console.error = originalConsoleError;
	checkEqual((await goodWaitPromise).width, 8, "받은 그림으로 풀림");
	checkEqual(goodHandlerLog.callList[0], goodImageAsset.getImage(), "받은 그림 함수는 그림 요소를 받음");
	checkEqual(goodImageAsset.isImageReady(), true, "받으면 참");
	checkEqual(missingHandlerLog.callList.length, 1, "못 받은 그림 함수는 한 번 불림");
	checkEqual(missingHandlerLog.callList[0], null, "못 받은 그림 함수는 null");
}

finish("imageassetready");
