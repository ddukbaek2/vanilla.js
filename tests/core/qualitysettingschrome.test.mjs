//==============================================================================
// 엔진 품질 설정의 크롬 시험. (NODE_PATH=$(npm root -g) node tests/core/qualitysettingschrome.test.mjs)
// - 헤드리스 크롬(창을 띄우지 않는다)에서 엔진을 돌려, 엔진이 EngineConfiguration 의 qualityLevel, qualityValues, antialias 로 품질 설정을 짓는지 본다.
// - 5 번째 tick 에서 여러 번 바꾸면 알림이 그 자리에서 오지 않고 다음 엔진 프레임 첫머리(6 번째 tick 앞)에 한 번만 오는지 본다.
// - 기기 한도(MAX_SAMPLES, 이방성, MAX_TEXTURE_SIZE, 실수 판)를 읽고 실제 값이 그 아래인지 본다.
//   puppeteer-core 나 크롬이 없으면 실패한다. (말없이 건너뛰지 않는다)
//==============================================================================
const System = globalThis;
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import url from "node:url";
import { createRequire } from "node:module";
import { gotoPage, launchBrowser } from "../chromepage.mjs";

const require = createRequire(import.meta.url);
const puppeteer = require("puppeteer-core");
const repositoryPath = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../..");
const contentTypeTable = { ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".html": "text/html" };
let checkCount = 0;
function check(condition, message) {
	checkCount++;
	if (!condition) {
		throw new System.Error("시험 실패: " + message);
	}
}

// 저장소를 잠깐 내주는 http 서버. (모듈은 file:// 로 못 불러온다)
const server = http.createServer((request, response) => {
	const requestPath = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
	if (requestPath === "/") {
		response.writeHead(200, { "Content-Type": "text/html" });
		response.end("<!doctype html><title>qualitysettings</title><style>html,body{margin:0;width:100%;height:100%}canvas{display:block;width:100%;height:100%}</style><body><canvas id=\"gameCanvas\"></canvas></body>");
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
await new System.Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const chromePathList = [
	...(process.env.CHROME_PATH ? [process.env.CHROME_PATH] : []),
	"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
	"C:/Program Files/Google/Chrome/Application/chrome.exe",
	"/usr/bin/google-chrome",
];
const executablePath = chromePathList.find((chromePath) => fs.existsSync(chromePath));
check(executablePath !== undefined, "크롬을 찾지 못함 (CHROME_PATH)");
const browser = await launchBrowser(puppeteer, { executablePath, headless: true });
let resultList = null;
try {
	resultList = [];
	for (const caseName of ["default", "configured", "antialiasOverride"]) {
		const page = await browser.newPage();
		await page.setViewport({ width: 640, height: 360, deviceScaleFactor: 1 });
		await gotoPage(page, "http://127.0.0.1:" + port + "/");
		const result = await page.evaluate(async (caseName) => {
			const { Engine, EngineConfiguration, Scene, Vector2, QualityLevel, QualityItem, WorldNode, ToonView3D, ToonScreenOutline, ToonVfx, HumanSkinRenderer, ToonRenderer, Material, Matrix4 } = await import("/import.js");
			const outcome = await new Promise((resolve) => {
				const eventList = [];
				let tickCount = 0;
				let qualitySettings = null;
				const followList = [];
				class MainScene extends Scene {
					tick(timeDelta) {
						super.tick(timeDelta);
						tickCount++;
						const engine = this.getEngine();
						eventList.push({ kind: "tick", tickCount: tickCount, frameNumber: engine.getFrameNumber() });
						if (tickCount === 5) {
							qualitySettings.setLevel(QualityLevel.low);
							qualitySettings.setValue(QualityItem.renderScale, 0.5);
							qualitySettings.setValue(QualityItem.renderScale, 0.6);
							qualitySettings.setValue(QualityItem.fxaa, true);
							eventList.push({ kind: "changed", renderScale: qualitySettings.getValue(QualityItem.renderScale) });
						}
						// 품질 따름: 뷰 매니저의 렌더 배율 상한과 툰 뷰의 렌더 스케일.
						const viewManager = engine.getViewManager();
						if (tickCount === 6) {
							followList.push({ maxRenderPixelRatio: viewManager.getMaxRenderPixelRatio(), isFollowing: viewManager.isQualityFollowing(QualityItem.maxRenderPixelRatio) });
						}
						if (tickCount === 7) {
							viewManager.setMaxRenderPixelRatio(1.5);
							qualitySettings.setValue(QualityItem.maxRenderPixelRatio, 3);
						}
						if (tickCount === 8) {
							followList.push({ maxRenderPixelRatio: viewManager.getMaxRenderPixelRatio(), isFollowing: viewManager.isQualityFollowing(QualityItem.maxRenderPixelRatio) });
							viewManager.setQualityFollowing(QualityItem.maxRenderPixelRatio, true);
						}
						if (tickCount === 9) {
							followList.push({ maxRenderPixelRatio: viewManager.getMaxRenderPixelRatio(), isFollowing: viewManager.isQualityFollowing(QualityItem.maxRenderPixelRatio) });
							const node = new WorldNode();
							node.setContentSizeXY(32, 32);
							const view = node.addComponent(ToonView3D);
							view.followQualitySettings();
							const followedRenderScale = view.getRenderScale();
							view.setRenderScale(0.5);
							const isFollowingAfterSet = view.isQualityFollowing(QualityItem.renderScale);
							qualitySettings.setValue(QualityItem.renderScale, 0.7);
							view.followQualitySettings();
							const keptRenderScale = view.getRenderScale();
							view.setQualityFollowing(QualityItem.renderScale, true);
							view.followQualitySettings();
							followList.push({ followedRenderScale, isFollowingAfterSet, keptRenderScale, refollowedRenderScale: view.getRenderScale(), qualityRenderScale: qualitySettings.getValue(QualityItem.renderScale) });
							// 화면 바깥선, 툰 파티클, 사람 피부 렌더러. (낮음 단계 0.5, 0.5, 4 를 따르고, 게임이 정하면 그 값, 다시 따르면 단계 값)
							const gl = engine.getGraphic().getWebGL2RenderingContext();
							const outline = new ToonScreenOutline(gl);
							const vfx = new ToonVfx(gl);
							const skinRenderer = new HumanSkinRenderer(gl);
							outline.followQualitySettings();
							vfx.followQualitySettings();
							skinRenderer.followQualitySettings();
							const followed = [outline.getResolutionScale(), vfx.getCountRatio(), skinRenderer.getShadowSampleCount()];
							outline.setResolutionScale(0.75);
							vfx.setCountRatio(0.25);
							skinRenderer.setShadowSampleCount(20);
							outline.followQualitySettings();
							vfx.followQualitySettings();
							skinRenderer.followQualitySettings();
							const kept = [outline.getResolutionScale(), vfx.getCountRatio(), skinRenderer.getShadowSampleCount()];
							const following = [outline.isQualityFollowing(QualityItem.outlineResolutionScale), vfx.isQualityFollowing(QualityItem.particleCountRatio), skinRenderer.isQualityFollowing(QualityItem.skinShadowSampleCount)];
							outline.setQualityFollowing(QualityItem.outlineResolutionScale, true);
							vfx.setQualityFollowing(QualityItem.particleCountRatio, true);
							skinRenderer.setQualityFollowing(QualityItem.skinShadowSampleCount, true);
							outline.followQualitySettings();
							vfx.followQualitySettings();
							skinRenderer.followQualitySettings();
							const refollowed = [outline.getResolutionScale(), vfx.getCountRatio(), skinRenderer.getShadowSampleCount()];
							followList.push({ followed, kept, following, refollowed });
						}
						if (tickCount === 10) {
							// LOD 배율과 UI 뒤 흐림. (낮음 단계 0.4, 꺼짐, 0.25 를 따르고, 게임이 정하면 그 값, 다시 따르면 따름 켬)
							const graphic = engine.getGraphic();
							const followedQuality = [engine.getLodBias(), graphic.isBackdropBlurEnabled(), graphic.getBackdropBlurResolutionScale()];
							const followingBefore = [engine.isQualityFollowing(QualityItem.lodBias), graphic.isQualityFollowing(QualityItem.backdropBlurEnabled), graphic.isQualityFollowing(QualityItem.backdropBlurResolutionScale)];
							engine.setLodBias(1.5);
							graphic.setBackdropBlurEnabled(true);
							graphic.setBackdropBlurResolutionScale(0.5);
							const keptQuality = [engine.getLodBias(), graphic.isBackdropBlurEnabled(), graphic.getBackdropBlurResolutionScale()];
							const followingAfter = [engine.isQualityFollowing(QualityItem.lodBias), graphic.isQualityFollowing(QualityItem.backdropBlurEnabled), graphic.isQualityFollowing(QualityItem.backdropBlurResolutionScale)];
							engine.setQualityFollowing(QualityItem.lodBias, true);
							graphic.setQualityFollowing(QualityItem.backdropBlurEnabled, true);
							graphic.setQualityFollowing(QualityItem.backdropBlurResolutionScale, true);
							const followingRestored = [engine.isQualityFollowing(QualityItem.lodBias), graphic.isQualityFollowing(QualityItem.backdropBlurEnabled), graphic.isQualityFollowing(QualityItem.backdropBlurResolutionScale)];
							const foliageFollowing = engine.isQualityFollowing(QualityItem.foliageDensityScale);
							const foliageDensityScales = [engine.getFoliageDensityScale(), ...[0.5, 3, -1, NaN].map((scale) => {
								engine.setFoliageDensityScale(scale);
								return engine.getFoliageDensityScale();
							})];
							foliageDensityScales.push(foliageFollowing, engine.isQualityFollowing(QualityItem.foliageDensityScale));
							engine.setQualityFollowing(QualityItem.foliageDensityScale, true);
							foliageDensityScales.push(engine.isQualityFollowing(QualityItem.foliageDensityScale));
							followList.push({ followedQuality, followingBefore, keptQuality, followingAfter, followingRestored, foliageDensityScales });
						}
						if (tickCount === 10) {
							const deviceLimits = qualitySettings.readDeviceLimits();
							qualitySettings.setLevel(QualityLevel.ultra);
							qualitySettings.setValue(QualityItem.textureAnisotropy, 16);
							const effectiveValues = {
								screenMsaaSampleCount: qualitySettings.readEffectiveValue(QualityItem.screenMsaaSampleCount),
								postProcessMsaaSampleCount: qualitySettings.readEffectiveValue(QualityItem.postProcessMsaaSampleCount),
								textureAnisotropy: qualitySettings.readEffectiveValue(QualityItem.textureAnisotropy),
								shadowResolution: qualitySettings.readEffectiveValue(QualityItem.shadowResolution),
								hdr: qualitySettings.readEffectiveValue(QualityItem.hdr),
							};
							const gl = engine.getGraphic().getWebGL2RenderingContext();
							const glError = gl.getError();
							resolve({ eventList, initial, deviceLimits, effectiveValues, glError, followList });
						}
					}
				}
				const engineConfiguration = new EngineConfiguration();
				engineConfiguration.canvasId = "gameCanvas";
				engineConfiguration.referenceResolutionSize = Vector2.create(640, 360);
				engineConfiguration.defaultFontUrl = "";
				engineConfiguration.useDevTools = false;
				if (caseName === "configured") {
					engineConfiguration.qualityLevel = QualityLevel.high;
					engineConfiguration.qualityValues = { renderScale: 0.5 };
					engineConfiguration.antialias = false;
				}
				if (caseName === "antialiasOverride") {
					engineConfiguration.antialias = false;
					engineConfiguration.qualityValues = { screenMsaaSampleCount: 2 };
				}
				const engine = new Engine(engineConfiguration);
				qualitySettings = engine.getQualitySettings();
				const initial = {
					isSame: qualitySettings === Engine.getEngine().getQualitySettings(),
					level: qualitySettings.getLevel(),
					isCustom: qualitySettings.isCustom(),
					changeSerial: qualitySettings.getChangeSerial(),
					screenMsaaSampleCount: qualitySettings.getValue(QualityItem.screenMsaaSampleCount),
					renderScale: qualitySettings.getValue(QualityItem.renderScale),
					json: qualitySettings.toJson(),
				};
				qualitySettings.addChangeListener((values, changedItemList) => {
					eventList.push({ kind: "notify", frameNumber: engine.getFrameNumber(), tickCount: tickCount, changedItemList: Array.from(changedItemList), renderScale: values.renderScale });
				});
				engine.run(new MainScene());
			});
			// 텍스처 품질. (낮음: 이방성 끔 1, 해상도 한계 1 → TEXTURE_BASE_LEVEL 1, 바뀌면 툰 렌더러가 다음 beginFrame 에서 다시 건다)
			const engine = Engine.getEngine();
			const qualitySettings = engine.getQualitySettings();
			const gl = engine.getGraphic().getWebGL2RenderingContext();
			const anisotropicExtension = gl.getExtension("EXT_texture_filter_anisotropic");
			const readTextureState = (texture) => {
				gl.bindTexture(gl.TEXTURE_2D, texture);
				const state = { baseLevel: gl.getTexParameter(gl.TEXTURE_2D, gl.TEXTURE_BASE_LEVEL), anisotropy: anisotropicExtension ? gl.getTexParameter(gl.TEXTURE_2D, anisotropicExtension.TEXTURE_MAX_ANISOTROPY_EXT) : -1 };
				gl.bindTexture(gl.TEXTURE_2D, null);
				return state;
			};
			qualitySettings.clearAllValues();
			qualitySettings.setLevel(QualityLevel.low);
			const textureCanvas = document.createElement("canvas");
			textureCanvas.width = 16;
			textureCanvas.height = 16;
			const materialTexture = await new Material(gl, null).createTexture({ source: textureCanvas, flipY: false, isColorData: false, anisotropy: 2 }, [255, 255, 255, 255]);
			const materialLow = readTextureState(materialTexture);
			const toonRenderer = new ToonRenderer(gl);
			const toonTexture = toonRenderer.createTexture({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4) });
			const toonLow = readTextureState(toonTexture);
			qualitySettings.setLevel(QualityLevel.medium);
			qualitySettings.setValue(QualityItem.textureAnisotropy, 4);
			const toonBeforeFrame = readTextureState(toonTexture);
			toonRenderer.beginFrame(Matrix4.createIdentity());
			toonRenderer.endFrame();
			const toonFollowed = readTextureState(toonTexture);
			// 툰 기능 덜기: 품질 항목 toonFeatureMask 를 다음 beginFrame 에 따른다. (덜지 않는 softShadow 는 버린다, 직접 걸면 따름을 끈다)
			const featureMaskBefore = toonRenderer.getFeatureQualityMask();
			qualitySettings.setValue(QualityItem.toonFeatureMask, ToonRenderer.readFeatureQualityMask(["matcap", "softShadow"]));
			toonRenderer.beginFrame(Matrix4.createIdentity());
			toonRenderer.endFrame();
			const featureMaskFollowed = toonRenderer.getFeatureQualityMask();
			toonRenderer.setFeatureQualityMask(0);
			const featureMask = { before: featureMaskBefore, followed: featureMaskFollowed, after: toonRenderer.getFeatureQualityMask(), isFollowingAfter: toonRenderer.isQualityFollowing(QualityItem.toonFeatureMask) };
			qualitySettings.setValue(QualityItem.toonFeatureMask, 0);
			const materialKept = readTextureState(materialTexture);
			toonRenderer.deleteTexture(toonTexture);
			gl.deleteTexture(materialTexture);
			outcome.textureCheck = { hasAnisotropy: anisotropicExtension !== null, materialLow, toonLow, toonBeforeFrame, toonFollowed, materialKept, featureMask, glError: gl.getError() };
			return outcome;
		}, caseName);
		await page.close();
		resultList.push({ caseName, result });
	}
}
finally {
	await browser.close();
	server.close();
}

for (const { caseName, result } of resultList) {
	const { eventList, initial, deviceLimits, effectiveValues, glError } = result;
	check(initial.isSame, caseName + ": Engine.getEngine().getQualitySettings() 가 같은 객체");
	check(initial.changeSerial === 0, caseName + ": 처음 값은 바뀜이 아님 " + initial.changeSerial);
	check(glError === 0, caseName + ": GL 오류 없음 " + glError);

	// 알림: 5 번째 tick 에서 바꾼 것을 다음 프레임 첫머리(6 번째 tick 앞)에 한 번.
	const notifyEventList = eventList.filter((event) => event.kind === "notify" && event.tickCount <= 5);
	check(notifyEventList.length === 1, caseName + ": 알림 한 번 " + JSON.stringify(notifyEventList));
	const notifyIndex = eventList.findIndex((event) => event.kind === "notify");
	const changedIndex = eventList.findIndex((event) => event.kind === "changed");
	const tick6Index = eventList.findIndex((event) => event.kind === "tick" && event.tickCount === 6);
	check(eventList[changedIndex].renderScale === 0.6, caseName + ": getValue 는 바꾼 바로 다음 줄부터 새 값");
	check(changedIndex < notifyIndex && notifyIndex === tick6Index - 1, caseName + ": 알림은 바꾼 tick 뒤, 다음 tick 바로 앞 " + changedIndex + " " + notifyIndex + " " + tick6Index);
	check(notifyEventList[0].frameNumber === eventList[tick6Index].frameNumber, caseName + ": 알림은 다음 프레임 " + notifyEventList[0].frameNumber + " " + eventList[tick6Index].frameNumber);
	check(notifyEventList[0].renderScale === 0.6 && notifyEventList[0].changedItemList.includes("renderScale") && notifyEventList[0].changedItemList.includes("fxaa"), caseName + ": 알림 값과 바뀐 항목 " + JSON.stringify(notifyEventList[0]));

	// 품질 따름. (뷰 매니저 렌더 배율 상한: 낮음 2, 게임이 정하면 따름 끔, 다시 따르면 항목 값 3 / 툰 뷰 렌더 스케일)
	const followList = result.followList;
	check(followList[0].maxRenderPixelRatio === 2 && followList[0].isFollowing, caseName + ": 뷰 매니저가 낮음 단계 렌더 배율 상한을 따름 " + JSON.stringify(followList[0]));
	check(followList[1].maxRenderPixelRatio === 1.5 && !followList[1].isFollowing, caseName + ": setMaxRenderPixelRatio 뒤 따르지 않음 " + JSON.stringify(followList[1]));
	check(followList[2].maxRenderPixelRatio === 3 && followList[2].isFollowing, caseName + ": 다시 따르면 항목 값 " + JSON.stringify(followList[2]));
	check(JSON.stringify(followList[4]) === JSON.stringify({ followed: [0.5, 0.5, 4], kept: [0.75, 0.25, 20], following: [false, false, false], refollowed: [0.5, 0.5, 4] }), caseName + ": 바깥선, 파티클, 피부 그림자 따름 " + JSON.stringify(followList[4]));
	check(JSON.stringify(followList[5]) === JSON.stringify({ followedQuality: [0.4, false, 0.25], followingBefore: [true, true, true], keptQuality: [1.5, true, 0.5], followingAfter: [false, false, false], followingRestored: [true, true, true], foliageDensityScales: [0.5, 0.5, 1, 0, 1, true, false, true] }), caseName + ": LOD 배율, UI 뒤 흐림 따름, 뿌리기 밀도 배율 " + JSON.stringify(followList[5]));
	check(followList[3].followedRenderScale === 0.6 && !followList[3].isFollowingAfterSet && followList[3].keptRenderScale === 0.5 && followList[3].refollowedRenderScale === 0.7, caseName + ": 툰 뷰 렌더 스케일 따름 " + JSON.stringify(followList[3]));

	// 텍스처 품질.
	const textureCheck = result.textureCheck;
	const lowAnisotropy = textureCheck.hasAnisotropy ? 1 : -1;
	const forcedAnisotropy = textureCheck.hasAnisotropy ? 4 : -1;
	check(textureCheck.glError === 0, caseName + ": 텍스처 품질 GL 오류 없음 " + textureCheck.glError);
	check(textureCheck.materialLow.baseLevel === 1 && textureCheck.materialLow.anisotropy === lowAnisotropy, caseName + ": 재질 텍스처가 낮음 단계로 올라감 " + JSON.stringify(textureCheck.materialLow));
	check(textureCheck.toonLow.baseLevel === 1 && textureCheck.toonLow.anisotropy === lowAnisotropy, caseName + ": 툰 텍스처가 낮음 단계로 올라감 " + JSON.stringify(textureCheck.toonLow));
	check(textureCheck.toonBeforeFrame.baseLevel === 1, caseName + ": 프레임 입구 전에는 그대로 " + JSON.stringify(textureCheck.toonBeforeFrame));
	check(textureCheck.featureMask.before === 0 && textureCheck.featureMask.followed === (8 + 1048576 + 2097152) * 4194304 && textureCheck.featureMask.after === 0 && textureCheck.featureMask.isFollowingAfter === false, caseName + ": 툰 기능 덜기가 품질 항목 toonFeatureMask 를 따름 (매트캡을 덜면 기대는 matcapTransform, matcapNormalTexture 도) " + JSON.stringify(textureCheck.featureMask));
	check(textureCheck.toonFollowed.baseLevel === 0 && textureCheck.toonFollowed.anisotropy === forcedAnisotropy, caseName + ": 툰 텍스처가 바뀐 값을 따름 " + JSON.stringify(textureCheck.toonFollowed));
	check(textureCheck.materialKept.baseLevel === 1, caseName + ": createTexture 로 돌려준 재질 텍스처는 부른 쪽 것이라 다시 걸지 않음 " + JSON.stringify(textureCheck.materialKept));

	// 기기 한도와 실제 값.
	check(deviceLimits !== null && deviceLimits.maximumSampleCount >= 4 && deviceLimits.maximumTextureSize >= 2048 && deviceLimits.maximumAnisotropy >= 1 && typeof deviceLimits.isFloatColorSupported === "boolean", caseName + ": 기기 한도 " + JSON.stringify(deviceLimits));
	const expectedScreenSampleCount = initial.screenMsaaSampleCount;
	check([0, 2, 4, 8].includes(effectiveValues.screenMsaaSampleCount) && effectiveValues.screenMsaaSampleCount <= deviceLimits.maximumSampleCount, caseName + ": 화면 MSAA 실제 값 " + effectiveValues.screenMsaaSampleCount + " (항목 " + expectedScreenSampleCount + ")");
	check(effectiveValues.postProcessMsaaSampleCount === Math.min(8, [0, 2, 4, 8].filter((step) => step <= deviceLimits.maximumSampleCount).pop()), caseName + ": 후처리 MSAA 실제 값 " + effectiveValues.postProcessMsaaSampleCount);
	check(effectiveValues.textureAnisotropy <= Math.max(1, deviceLimits.maximumAnisotropy), caseName + ": 이방성 실제 값 " + effectiveValues.textureAnisotropy);
	check(effectiveValues.shadowResolution === Math.min(4096, deviceLimits.maximumTextureSize), caseName + ": 그림자 실제 값 " + effectiveValues.shadowResolution);
	check(effectiveValues.hdr === deviceLimits.isFloatColorSupported, caseName + ": hdr 실제 값 " + effectiveValues.hdr);
}

// 엔진 설정으로 지은 처음 값.
const defaultResult = resultList.find((entry) => entry.caseName === "default").result;
check(defaultResult.initial.level === "medium" && !defaultResult.initial.isCustom && defaultResult.initial.screenMsaaSampleCount === 4 && defaultResult.initial.renderScale === 1, "기본 엔진은 보통, 덮어쓰기 없음 " + JSON.stringify(defaultResult.initial));
check(JSON.stringify(defaultResult.initial.json) === JSON.stringify({ level: "medium", values: {}, levelValues: {} }), "기본 엔진 toJson " + JSON.stringify(defaultResult.initial.json));
const configuredResult = resultList.find((entry) => entry.caseName === "configured").result;
check(configuredResult.initial.level === "high" && configuredResult.initial.isCustom && configuredResult.initial.renderScale === 0.5 && configuredResult.initial.screenMsaaSampleCount === 0, "qualityLevel high, qualityValues, antialias false " + JSON.stringify(configuredResult.initial));
check(JSON.stringify(configuredResult.initial.json) === JSON.stringify({ level: "high", values: { renderScale: 0.5, screenMsaaSampleCount: 0 }, levelValues: {} }), "덮어쓴 값 toJson (QualityItem 차례) " + JSON.stringify(configuredResult.initial.json));
const overrideResult = resultList.find((entry) => entry.caseName === "antialiasOverride").result;
check(overrideResult.initial.screenMsaaSampleCount === 2, "qualityValues 의 screenMsaaSampleCount 가 antialias false 를 이김 " + overrideResult.initial.screenMsaaSampleCount);
console.log("엔진 품질 설정 크롬 시험 통과 (" + checkCount + " 검사)");
