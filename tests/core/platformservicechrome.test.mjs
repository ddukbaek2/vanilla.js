//==============================================================================
// 플랫폼 서비스 자리의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/platformservicechrome.test.mjs)
// - 러스트 판 짝: src/platform/service/mod.rs 의 engine_replaces_and_removes_platform_service 와 user_change_reaches_page_event_listener. (끼우고 빼는 차례와 사용자 바뀜 알림이 같다)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 돌린다.
//==============================================================================
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { check, checkEqual, finish } from "../testcheck.mjs";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");

const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>platformservice</title><link rel=\"icon\" href=\"data:,\"><style>body{margin:0}</style>");
		return;
	}
	const filePath = path.join(repositoryPath, requestPath);
	if (!filePath.startsWith(repositoryPath) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
		response.writeHead(404);
		response.end();
		return;
	}
	response.writeHead(200, { "Content-Type": contentTypeTable[path.extname(filePath)] ?? "application/octet-stream" });
	fs.createReadStream(filePath).pipe(response);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
let result = null;
try {
	const page = await browser.newPage();
	await page.setViewport({ width: 640, height: 360 });
	page.on("pageerror", (error) => {
		console.log("페이지 오류: " + error.message);
	});
	// 씬 로드는 오류를 console.error 로만 남긴다. (SceneManager.loadScene 의 catch) 그것도 보이게 한다.
	page.on("console", (message) => {
		if (message.type() === "error") {
			console.log("콘솔 오류: " + message.text() + (message.location()?.url ? " (" + message.location().url + ")" : ""));
		}
	});
	await gotoPage(page, "http://127.0.0.1:" + port + "/");
	result = await page.evaluate(async () => {
		const { Engine, EngineConfiguration, UIScene, Vector2, PlatformService, PlatformServiceError, PlatformServiceErrorKind, PlatformSignInMode, PlatformUser, MemorySaveStorage, SaveGameManager, PageEvent, PlatformType } = await import("/import.js");
		const output = {};
		const waitFrames = (count) => new Promise((resolve) => {
			let left = count;
			const step = () => {
				left -= 1;
				if (left <= 0) {
					resolve();
				}
				else {
					requestAnimationFrame(step);
				}
			};
			requestAnimationFrame(step);
		});
		const engineConfiguration = new EngineConfiguration();
		engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
		engineConfiguration.useDevTools = false;
		engineConfiguration.defaultFontUrl = "";
		const engine = new Engine(engineConfiguration);
		engine.run(new UIScene());

		// 부른 차례를 적는 플랫폼 서비스.
		const callList = [];
		class RecordingPlatformService extends PlatformService {
			constructor(name, isAvailable, initializePromise = Promise.resolve()) {
				super();
				this.name = name;
				this.isAvailable = isAvailable;
				this.initializePromise = initializePromise;
				this.updateCount = 0;
				this.isUpdateFailing = false;
				this.isUserChanged = false;
			}

			getName() {
				return this.name;
			}

			async initialize() {
				callList.push(this.name + " initialize");
				await this.initializePromise;
				if (!this.isAvailable) {
					throw new PlatformServiceError(PlatformServiceErrorKind.notAvailable, 0, "initialize");
				}
			}

			update() {
				++this.updateCount;
				if (this.isUpdateFailing) {
					throw new Error("update failed on purpose");
				}
			}

			takeUserChanged() {
				const isUserChanged = this.isUserChanged;
				this.isUserChanged = false;
				return isUserChanged;
			}

			shutdown() {
				callList.push(this.name + " shutdown");
			}
		}
		const readError = async (promise) => {
			try {
				await promise;
				return null;
			}
			catch (error) {
				return { isPlatformServiceError: error instanceof PlatformServiceError, kind: error.kind, message: error.message };
			}
		};

		// 끼우고, 실패한 것은 끼우지 않고, 뺀다.
		output.emptyService = engine.getPlatformService();
		const first = new RecordingPlatformService("first", true);
		await engine.setPlatformService(first);
		output.firstName = engine.getPlatformService().getName();
		await waitFrames(5);
		output.firstUpdateCount = first.updateCount;
		output.secondError = await readError(engine.setPlatformService(new RecordingPlatformService("second", false)));
		output.afterFailure = engine.getPlatformService();
		const third = new RecordingPlatformService("third", true);
		await engine.setPlatformService(third);

		// 사용자가 바뀌면 다음 프레임에 한 번만 알리고, 리스너가 서비스를 꺼내 쓴다.
		const userChangeList = [];
		const pageEventListener = (pageEvent) => {
			userChangeList.push(pageEvent + " " + engine.getPlatformService().getName());
		};
		engine.addPageEventListener(pageEventListener);
		await waitFrames(3);
		output.beforeUserChangeCount = userChangeList.length;
		third.isUserChanged = true;
		await waitFrames(5);
		engine.removePageEventListener(pageEventListener);
		output.userChangeText = userChangeList.join(", ");
		output.isUserChangeNamed = PageEvent.userChanged === "userChanged";
		output.isDefaultUserChanged = new PlatformService().takeUserChanged();
		output.consolePlatformName = PlatformType.console;

		// 갱신에서 던진 오류가 엔진 루프를 멈추지 않는다.
		const originalError = console.error;
		console.error = () => {};
		third.isUpdateFailing = true;
		const frameNumber = engine.getFrameNumber();
		await waitFrames(5);
		output.frameAdvance = engine.getFrameNumber() - frameNumber;
		console.error = originalError;
		engine.removePlatformService();
		engine.removePlatformService();
		output.callList = callList.slice();

		// 시작을 기다리는 동안 빼면 cancelled 로 거절하고 끝낸다.
		callList.length = 0;
		let finishInitialize = null;
		const slowError = readError(engine.setPlatformService(new RecordingPlatformService("slow", true, new Promise((resolve) => {
			finishInitialize = resolve;
		}))));
		engine.removePlatformService();
		finishInitialize();
		output.slowError = await slowError;
		output.slowCallList = callList.slice();
		output.afterSlow = engine.getPlatformService();

		// 하지 않는 일은 notSupported.
		const emptyService = new PlatformService();
		output.notSupportedKinds = [
			(await readError(emptyService.signIn(PlatformSignInMode.silent))).kind,
			(await readError(emptyService.setAchievementProgress("1", 100))).kind,
			(await readError(emptyService.requestSaveStorage())).kind
		];
		output.emptyUser = emptyService.getSignedInUser();
		output.errorMessage = new PlatformServiceError(PlatformServiceErrorKind.failed, 0x80070005 | 0, "signIn").message;

		// 받은 저장소를 SaveGameManager 가 그대로 쓴다.
		class StoragePlatformService extends PlatformService {
			storage = new MemorySaveStorage();

			async signIn() {
				return new PlatformUser("1000", "Player");
			}

			async requestSaveStorage() {
				return this.storage;
			}
		}
		const storageService = new StoragePlatformService();
		output.userName = (await storageService.signIn(PlatformSignInMode.allowUi)).displayName;
		const saveGameManager = new SaveGameManager("platform", 1);
		saveGameManager.setStorage(await storageService.requestSaveStorage());
		saveGameManager.save("slot", { gold: 3 });
		output.savedKeyCount = storageService.storage.listKeys("").length;
		return output;
	});
}
finally {
	await browser.close();
	server.close();
}

const notSupportedKind = "notSupported";
checkEqual(result.emptyService, null, "끼우기 전에는 null");
checkEqual(result.firstName, "first", "끼운 서비스를 꺼냄");
check(result.firstUpdateCount >= 3, "프레임마다 갱신 " + result.firstUpdateCount);
check(result.secondError !== null && result.secondError.isPlatformServiceError && result.secondError.kind === "notAvailable", "시작 실패는 그 오류로 거절");
checkEqual(result.afterFailure, null, "시작에 실패한 서비스는 끼우지 않음");
checkEqual(result.beforeUserChangeCount, 0, "바뀌지 않으면 알리지 않음");
checkEqual(result.userChangeText, "userChanged third", "사용자가 바뀌면 한 번 알림");
check(result.isUserChangeNamed && !result.isDefaultUserChanged, "PageEvent.userChanged 와 takeUserChanged 의 기본값");
checkEqual(result.consolePlatformName, "Console", "게임기의 플랫폼 이름");
check(result.frameAdvance >= 3, "갱신 오류가 엔진을 멈추지 않음 " + result.frameAdvance);
checkEqual(result.callList.join(", "), "first initialize, first shutdown, second initialize, third initialize, third shutdown", "끼우고 빼는 차례");
checkEqual(result.slowError?.kind, "cancelled", "기다리는 동안 빼면 cancelled");
checkEqual(result.slowCallList.join(", "), "slow initialize, slow shutdown", "늦게 시작한 서비스는 바로 끝냄");
checkEqual(result.afterSlow, null, "늦게 시작한 서비스는 끼우지 않음");
checkEqual(result.notSupportedKinds.join(", "), [notSupportedKind, notSupportedKind, notSupportedKind].join(", "), "하지 않는 일은 notSupported");
checkEqual(result.emptyUser, null, "로그인하지 않았으면 null");
checkEqual(result.errorMessage, "signIn: failed (0x80070005)", "오류 글에 번호");
checkEqual(result.userName, "Player", "로그인한 사용자");
check(result.savedKeyCount > 0, "SaveGameManager 가 받은 저장소에 저장");
finish("플랫폼 서비스 자리 (크롬)");
