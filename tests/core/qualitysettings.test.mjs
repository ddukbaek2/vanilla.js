//==============================================================================
// 품질 설정 시험. (node tests/core/qualitysettings.test.mjs)
// - 단계 표(낮음, 보통, 높음, 최고), 단계 고르기, 덮어쓰기와 풀기, 범위 자르기, JSON 왕복, 알림을 모아 한 번 부르기, 모르는 항목과 값.
// - 러스트 판 짝: src/core/qualitysettings.rs 의 시험이 같은 기대값을 본다.
// - 엔진 프레임 첫머리에 알림이 한 번 오는지는 tests/core/qualitysettingschrome.test.mjs 에서 본다.
//==============================================================================
import * as Vanilla from "../../import.js";
import { check, checkEqual, checkJson, finish } from "../testcheck.mjs";

const { QualitySettings, QualityLevel, QualityItem, ShadowFilter, AmbientOcclusionMethod, FrontHairShadowPath, ScreenMsaaPath, EngineConfiguration } = Vanilla;

// 경고를 모아 센다. (모르는 항목과 값은 경고를 찍고 무시한다)
const warningList = [];
const originalWarn = console.warn;
console.warn = (...argumentList) => {
	warningList.push(argumentList.map((argument) => String(argument)).join(" "));
};

// 단계 표. (설계 4.1, 보통은 지금 엔진의 처음 값)
const expectedLevelTable = {
	maxRenderPixelRatio: [2, 0, 0, 0],
	renderScale: [0.8, 1, 1, 1],
	screenMsaaSampleCount: [0, 4, 4, 8],
	postProcessMsaaSampleCount: [0, 0, 4, 8],
	fxaa: [false, false, false, true],
	shadowEnabled: [false, true, true, true],
	shadowResolution: [1024, 2048, 2048, 4096],
	shadowFilter: ["hard", "pcf3x3", "pcss16", "pcss32"],
	localShadowEnabled: [false, true, true, true],
	localShadowResolution: [1024, 2048, 2048, 4096],
	localShadowTileResolution: [512, 1024, 1024, 2048],
	characterShadowResolution: [0, 0, 1024, 2048],
	pointLightLimit: [4, 8, 8, 8],
	environmentReflection: [false, true, true, true],
	environmentReflectionResolution: [64, 128, 256, 256],
	reflectionProbeBlending: [false, true, true, true],
	reflectionProbeBoxProjection: [false, true, true, true],
	lightmapHdr: [false, true, true, true],
	lightmapDirectional: [false, true, true, true],
	lightmapBicubic: [false, false, true, true],
	ambientOcclusion: [false, false, true, true],
	ambientOcclusionMethod: ["standard", "standard", "standard", "standard"],
	ambientOcclusionResolutionScale: [0.5, 0.5, 0.5, 1],
	capsuleAmbientOcclusion: [false, false, true, true],
	depthRim: [false, true, true, true],
	bloomHighPrecision: [false, false, true, true],
	bloomResolutionScale: [0.5, 0.5, 0.5, 0.5],
	bloomMaximumIterationCount: [0, 0, 0, 0],
	hdr: [true, true, true, true],
	outlineResolutionScale: [0.5, 1, 1, 1],
	particleCountRatio: [0.5, 1, 1, 1],
	textureAnisotropy: [1, 0, 0, 8],
	textureMipmapLimit: [1, 0, 0, 0],
	toonFeatureMask: [0, 0, 0, 0],
	skinShadowSampleCount: [4, 12, 12, 24],
	screenSpaceReflection: [false, false, true, true],
	screenSpaceReflectionResolutionScale: [0.5, 0.5, 0.5, 1],
	screenSpaceReflectionStepCount: [48, 48, 48, 96],
	glareStreakCount: [4, 4, 4, 6],
	glarePassCount: [2, 3, 3, 3],
	viewNormalTarget: [false, false, true, true],
	frontHairShadowPath: ["mesh", "mesh", "screenSpace", "screenSpace"],
	shadowPenetration: [false, true, true, true],
	lodBias: [0.4, 1, 1, 2],
	foliageDensityScale: [0.5, 1, 1, 1],
	backdropBlurEnabled: [false, true, true, true],
	backdropBlurResolutionScale: [0.25, 1, 1, 1],
};
const levelList = [QualityLevel.low, QualityLevel.medium, QualityLevel.high, QualityLevel.ultra];

// 열거와 항목 차례.
{
	checkJson(Object.values(QualityLevel), ["low", "medium", "high", "ultra"], "QualityLevel 값");
	checkJson(Object.keys(QualityItem), Object.keys(expectedLevelTable), "QualityItem 차례");
	for (const item of Object.keys(QualityItem)) {
		checkEqual(QualityItem[item], item, "QualityItem 글 값은 이름과 같음 " + item);
	}
	checkJson(Object.values(ShadowFilter), ["hard", "pcf3x3", "pcss16", "pcss32"], "ShadowFilter 값");
	checkJson(Object.values(AmbientOcclusionMethod), ["standard", "light"], "AmbientOcclusionMethod 값");
	checkJson(Object.values(FrontHairShadowPath), ["mesh", "screenSpace"], "FrontHairShadowPath 값");
	checkJson(Object.values(ScreenMsaaPath), ["engine", "canvas"], "ScreenMsaaPath 값");
	check(Object.isFrozen(QualityLevel) && Object.isFrozen(QualityItem), "열거는 얼림");
}

// 엔진 설정 처음 값. (보통, 덮어쓰기 없음, 엔진 화면 판 길)
{
	const engineConfiguration = new EngineConfiguration();
	checkEqual(engineConfiguration.qualityLevel, QualityLevel.medium, "EngineConfiguration.qualityLevel 처음 보통");
	checkEqual(engineConfiguration.qualityValues, null, "EngineConfiguration.qualityValues 처음 null");
	checkEqual(engineConfiguration.screenMsaaPath, ScreenMsaaPath.canvas, "EngineConfiguration.screenMsaaPath 처음 canvas");
}

// 단계마다 표 값, 처음 단계 보통.
{
	const qualitySettings = new QualitySettings();
	checkEqual(qualitySettings.getLevel(), QualityLevel.medium, "처음 단계 보통");
	check(!qualitySettings.isCustom(), "처음은 덮어쓰기 없음");
	checkEqual(qualitySettings.getChangeSerial(), 0, "처음 바뀜 차례 0");
	for (let levelIndex = 0; levelIndex < levelList.length; ++levelIndex) {
		const level = levelList[levelIndex];
		qualitySettings.setLevel(level);
		const values = qualitySettings.readValues();
		const levelValues = qualitySettings.readLevelValues(level);
		check(Object.isFrozen(values) && Object.isFrozen(levelValues), "사본은 얼림 " + level);
		checkJson(Object.keys(values), Object.keys(expectedLevelTable), "readValues 키 차례 " + level);
		for (const item of Object.keys(expectedLevelTable)) {
			const expectedValue = expectedLevelTable[item][levelIndex];
			checkEqual(values[item], expectedValue, "readValues " + level + " " + item);
			checkEqual(qualitySettings.getValue(item), expectedValue, "getValue " + level + " " + item);
			checkEqual(levelValues[item], expectedValue, "readLevelValues " + level + " " + item);
		}
	}
	checkEqual(qualitySettings.readValues(), qualitySettings.readValues(), "바뀌지 않았으면 readValues 는 같은 객체");
	checkEqual(new QualitySettings(QualityLevel.high).getLevel(), QualityLevel.high, "생성자 단계");
	checkEqual(new QualitySettings("").getLevel(), QualityLevel.medium, "빈 글 단계는 보통");
}

// 덮어쓰기와 풀기. (단계를 바꿔도 덮어쓴 값이 남음)
{
	const qualitySettings = new QualitySettings();
	qualitySettings.setValue(QualityItem.screenMsaaSampleCount, 2);
	check(qualitySettings.isCustom(), "덮어쓰면 isCustom");
	check(qualitySettings.isValueOverridden(QualityItem.screenMsaaSampleCount), "isValueOverridden");
	check(!qualitySettings.isValueOverridden(QualityItem.renderScale), "덮어쓰지 않은 항목");
	checkEqual(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), 2, "덮어쓴 값");
	qualitySettings.setLevel(QualityLevel.ultra);
	checkEqual(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), 2, "단계를 바꿔도 덮어쓴 값");
	checkEqual(qualitySettings.getValue(QualityItem.postProcessMsaaSampleCount), 8, "덮어쓰지 않은 항목은 새 단계 값");
	qualitySettings.clearValue(QualityItem.screenMsaaSampleCount);
	checkEqual(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), 8, "풀면 단계 값");
	check(!qualitySettings.isCustom(), "다 풀면 isCustom 거짓");
	qualitySettings.setValue(QualityItem.fxaa, false);
	qualitySettings.setValue(QualityItem.shadowFilter, ShadowFilter.pcf3x3);
	check(qualitySettings.isCustom(), "둘 덮어씀");
	qualitySettings.clearAllValues();
	check(!qualitySettings.isCustom(), "clearAllValues");
	checkEqual(qualitySettings.getValue(QualityItem.fxaa), true, "clearAllValues 뒤 단계 값");
	const serial = qualitySettings.getChangeSerial();
	qualitySettings.setLevel(QualityLevel.ultra);
	qualitySettings.clearAllValues();
	qualitySettings.clearValue(QualityItem.fxaa);
	checkEqual(qualitySettings.getChangeSerial(), serial, "바뀌지 않는 호출은 차례 번호를 올리지 않음");
	qualitySettings.setValue(QualityItem.fxaa, false);
	checkEqual(qualitySettings.getChangeSerial(), serial + 1, "바꾸면 차례 번호 하나 오름");
}

// 범위 자르기. (자른 값을 쥐고 getValue 가 그 값)
{
	const qualitySettings = new QualitySettings();
	const cases = [
		[QualityItem.screenMsaaSampleCount, 1, 0], [QualityItem.screenMsaaSampleCount, 2, 2], [QualityItem.screenMsaaSampleCount, 3, 4],
		[QualityItem.screenMsaaSampleCount, 5, 8], [QualityItem.screenMsaaSampleCount, 16, 8], [QualityItem.screenMsaaSampleCount, -4, 0],
		[QualityItem.postProcessMsaaSampleCount, 4.5, 8],
		[QualityItem.renderScale, 10, 4], [QualityItem.renderScale, 0, 0.05], [QualityItem.renderScale, 0.75, 0.75],
		[QualityItem.maxRenderPixelRatio, -1, 0], [QualityItem.maxRenderPixelRatio, 1.5, 1.5],
		[QualityItem.shadowResolution, 1000.7, 1000], [QualityItem.shadowResolution, 1, 16], [QualityItem.shadowResolution, 100000, 16384],
		[QualityItem.characterShadowResolution, 0, 0],
		[QualityItem.pointLightLimit, 20, 8], [QualityItem.pointLightLimit, 2.9, 2],
		[QualityItem.outlineResolutionScale, 0.1, 0.25], [QualityItem.particleCountRatio, 2, 1],
		[QualityItem.textureAnisotropy, 32, 16], [QualityItem.textureMipmapLimit, 9, 3],
		[QualityItem.skinShadowSampleCount, 0, 1], [QualityItem.skinShadowSampleCount, 100, 24],
		[QualityItem.glareStreakCount, 5, 5], [QualityItem.glareStreakCount, 4.6, 5], [QualityItem.glareStreakCount, 1, 2], [QualityItem.glareStreakCount, 12, 8],
		[QualityItem.glarePassCount, 9, 4], [QualityItem.glarePassCount, 2.4, 2], [QualityItem.glarePassCount, 2.5, 3], [QualityItem.screenSpaceReflectionStepCount, 1000, 256],
		[QualityItem.toonFeatureMask, 5.5, 5], [QualityItem.toonFeatureMask, -1, 0],
	];
	for (const [item, value, expectedValue] of cases) {
		qualitySettings.setValue(item, value);
		checkEqual(qualitySettings.getValue(item), expectedValue, "자르기 " + item + " " + value);
	}
	qualitySettings.setLevelValues(QualityLevel.low, { renderScale: 0.01, screenMsaaSampleCount: 3 });
	const lowValues = qualitySettings.readLevelValues(QualityLevel.low);
	checkEqual(lowValues.renderScale, 0.05, "setLevelValues 도 자름");
	checkEqual(lowValues.screenMsaaSampleCount, 4, "setLevelValues 표본 수 계단");
}

// 모르는 항목, 단계, 꼴이 틀린 값. (경고를 찍고 무시, 값과 차례 번호는 그대로)
{
	const qualitySettings = new QualitySettings();
	const serial = qualitySettings.getChangeSerial();
	const valuesBefore = qualitySettings.readValues();
	warningList.length = 0;
	qualitySettings.setValue("motionBlur", true);
	qualitySettings.setValue(QualityItem.fxaa, 1);
	qualitySettings.setValue(QualityItem.fxaa, "true");
	qualitySettings.setValue(QualityItem.renderScale, Number.NaN);
	qualitySettings.setValue(QualityItem.renderScale, "0.5");
	qualitySettings.setValue(QualityItem.renderScale, Number.POSITIVE_INFINITY);
	qualitySettings.setValue(QualityItem.shadowFilter, "pcf5x5");
	qualitySettings.setValue(QualityItem.frontHairShadowPath, null);
	qualitySettings.setLevel("epic");
	qualitySettings.setLevel(undefined);
	qualitySettings.clearValue("motionBlur");
	qualitySettings.setLevelValues("epic", { renderScale: 0.5 });
	qualitySettings.setLevelValues(QualityLevel.medium, { motionBlur: true, fxaa: "yes" });
	checkEqual(warningList.length, 14, "모르는 것과 틀린 꼴마다 경고 하나");
	checkEqual(qualitySettings.getChangeSerial(), serial, "무시한 호출은 차례 번호를 올리지 않음");
	checkEqual(qualitySettings.readValues(), valuesBefore, "무시한 호출은 값을 바꾸지 않음");
	checkEqual(qualitySettings.getLevel(), QualityLevel.medium, "모르는 단계는 무시");
	check(!qualitySettings.isCustom(), "모르는 항목은 덮어쓰지 않음");
	checkEqual(qualitySettings.getValue("motionBlur"), undefined, "모르는 항목 getValue 는 undefined");
	checkEqual(qualitySettings.readEffectiveValue("motionBlur"), undefined, "모르는 항목 readEffectiveValue 는 undefined");
	checkEqual(qualitySettings.readLevelValues("epic"), null, "모르는 단계 readLevelValues 는 null");
	check(!qualitySettings.isValueOverridden("motionBlur"), "모르는 항목 isValueOverridden 거짓");
	warningList.length = 0;
	const unknownLevelSettings = new QualitySettings("epic", { motionBlur: true, renderScale: 0.5, fxaa: 2 });
	checkEqual(unknownLevelSettings.getLevel(), QualityLevel.medium, "생성자의 모르는 단계는 보통");
	checkEqual(unknownLevelSettings.getValue(QualityItem.renderScale), 0.5, "생성자 덮어쓰기는 아는 항목만");
	check(!unknownLevelSettings.isValueOverridden(QualityItem.fxaa), "생성자 틀린 꼴 값은 뺌");
	checkEqual(unknownLevelSettings.getChangeSerial(), 0, "생성자 덮어쓰기는 바뀜이 아님");
	checkEqual(warningList.length, 3, "생성자 경고 셋 (단계, 항목, 꼴)");
	checkEqual(qualitySettings.addChangeListener("listener"), 0, "함수가 아닌 리스너는 0");
	check(!qualitySettings.removeChangeListener(12345), "없는 리스너 번호 빼기는 거짓");
}

// 알림: 바꾼 자리에서 부르지 않고 dispatchChanges 에서 한 번, 바뀐 항목만.
{
	const qualitySettings = new QualitySettings();
	const callList = [];
	const listenerId = qualitySettings.addChangeListener((values, changedItemList) => {
		callList.push({ values, changedItemList });
	});
	check(listenerId > 0, "리스너 번호");
	check(!qualitySettings.dispatchChanges(), "바뀐 것이 없으면 알리지 않음");
	qualitySettings.setLevel(QualityLevel.low);
	qualitySettings.setValue(QualityItem.renderScale, 0.5);
	qualitySettings.setValue(QualityItem.renderScale, 0.6);
	checkEqual(callList.length, 0, "바꾼 자리에서 부르지 않음");
	checkEqual(qualitySettings.getValue(QualityItem.renderScale), 0.6, "getValue 는 바로 새 값");
	check(qualitySettings.dispatchChanges(), "모아 알림");
	checkEqual(callList.length, 1, "여러 번 바꿔도 한 번");
	checkEqual(callList[0].values, qualitySettings.readValues(), "알림 values 는 readValues");
	checkJson(callList[0].changedItemList, Object.keys(expectedLevelTable).filter((item) => expectedLevelTable[item][0] !== expectedLevelTable[item][1]), "바뀐 항목 목록 (보통 → 낮음, 렌더 배율은 0.6 이라 들어감)");
	check(callList[0].changedItemList.includes(QualityItem.renderScale), "렌더 배율 바뀜");
	check(Object.isFrozen(callList[0].changedItemList), "바뀐 항목 목록은 얼림");
	check(!qualitySettings.dispatchChanges(), "다음 프레임에는 다시 알리지 않음");
	checkEqual(callList.length, 1, "한 번만");

	// 바꿨다 되돌리면 알리지 않음.
	qualitySettings.setLevel(QualityLevel.ultra);
	qualitySettings.setLevel(QualityLevel.low);
	check(!qualitySettings.dispatchChanges(), "되돌리면 알리지 않음");

	// 단계만 바뀌고 값이 같으면 빈 목록으로 알림.
	const sameSettings = new QualitySettings(QualityLevel.high);
	sameSettings.setLevelValues(QualityLevel.ultra, sameSettings.readLevelValues(QualityLevel.high));
	const sameCallList = [];
	sameSettings.addChangeListener((values, changedItemList) => {
		sameCallList.push(changedItemList);
	});
	sameSettings.setLevel(QualityLevel.ultra);
	check(sameSettings.dispatchChanges(), "단계만 바뀌어도 알림");
	checkJson(sameCallList, [[]], "단계만 바뀌면 빈 목록");

	// 리스너 안에서 바꾼 것은 다음 알림, 던진 예외는 다음 리스너를 막지 않음, 뺀 리스너는 부르지 않음.
	const orderList = [];
	const errorList = [];
	const originalError = console.error;
	console.error = (error) => {
		errorList.push(String(error));
	};
	let secondListenerId = 0;
	qualitySettings.addChangeListener(() => {
		orderList.push("throw");
		qualitySettings.removeChangeListener(secondListenerId);
		throw new Error("listener error");
	});
	secondListenerId = qualitySettings.addChangeListener(() => {
		orderList.push("removed");
	});
	qualitySettings.addChangeListener(() => {
		orderList.push("change");
		if (qualitySettings.getValue(QualityItem.fxaa) === false) {
			qualitySettings.setValue(QualityItem.fxaa, true);
		}
	});
	qualitySettings.removeChangeListener(listenerId);
	qualitySettings.setValue(QualityItem.pointLightLimit, 2);
	qualitySettings.dispatchChanges();
	checkJson(orderList, ["throw", "change"], "예외 뒤에도 다음 리스너, 뺀 리스너는 건너뜀");
	checkEqual(errorList.length, 1, "리스너 예외는 console.error 한 번");
	checkEqual(callList.length, 1, "removeChangeListener 로 뺀 리스너는 부르지 않음");
	orderList.length = 0;
	check(qualitySettings.dispatchChanges(), "리스너 안에서 바꾼 것은 다음 알림");
	checkJson(orderList, ["throw", "change"], "다음 알림 차례");
	console.error = originalError;
}

// JSON 왕복.
{
	const qualitySettings = new QualitySettings();
	checkJson(qualitySettings.toJson(), { level: "medium", values: {}, levelValues: {} }, "처음 toJson");
	qualitySettings.setLevel(QualityLevel.high);
	qualitySettings.setValue(QualityItem.shadowFilter, ShadowFilter.hard);
	qualitySettings.setValue(QualityItem.screenMsaaSampleCount, 2);
	qualitySettings.setLevelValues(QualityLevel.low, { renderScale: 0.75, shadowEnabled: true });
	qualitySettings.setLevelValues(QualityLevel.low, { shadowEnabled: false });
	const json = qualitySettings.toJson();
	checkJson(json, { level: "high", values: { screenMsaaSampleCount: 2, shadowFilter: "hard" }, levelValues: { low: { renderScale: 0.75 } } }, "toJson 은 덮어쓴 것과 고친 단계 값만 (QualityItem 차례)");
	const jsonText = JSON.stringify(json);

	const loadedSettings = new QualitySettings(QualityLevel.low, { fxaa: true });
	loadedSettings.setLevelValues(QualityLevel.ultra, { renderScale: 2 });
	check(loadedSettings.applyJson(jsonText), "JSON 글 걸기");
	checkJson(loadedSettings.toJson(), json, "JSON 왕복이 같음 (values 와 levelValues 칸은 그 칸 전체)");
	checkJson(loadedSettings.readValues(), qualitySettings.readValues(), "왕복 뒤 지금 값 같음");
	checkEqual(loadedSettings.readLevelValues(QualityLevel.ultra).renderScale, 1, "levelValues 칸이 있으면 다른 단계 표는 엔진 기본으로");
	check(!loadedSettings.isValueOverridden(QualityItem.fxaa), "values 칸이 있으면 그 밖의 덮어쓰기는 풂");

	const objectSettings = new QualitySettings();
	check(objectSettings.applyJson(json), "JSON 객체 걸기");
	checkJson(objectSettings.toJson(), json, "객체 왕복");

	// 없는 키는 그대로.
	const partialSettings = new QualitySettings(QualityLevel.high, { fxaa: true });
	partialSettings.setLevelValues(QualityLevel.low, { renderScale: 0.6 });
	check(partialSettings.applyJson({ level: "low" }), "level 만 걸기");
	checkEqual(partialSettings.getLevel(), QualityLevel.low, "level 칸");
	checkEqual(partialSettings.getValue(QualityItem.fxaa), true, "values 칸이 없으면 덮어쓰기 그대로");
	checkEqual(partialSettings.getValue(QualityItem.renderScale), 0.6, "levelValues 칸이 없으면 단계 표 그대로");
	check(partialSettings.applyJson("{ \"values\": {} }"), "빈 values 걸기");
	check(!partialSettings.isCustom(), "빈 values 는 덮어쓰기를 모두 풂");

	// 모르는 키, 단계, 항목, 꼴은 그것만 빼고 건다.
	warningList.length = 0;
	const unknownSettings = new QualitySettings();
	check(unknownSettings.applyJson({ level: "cinematic", values: { motionBlur: 1, renderScale: 0.5, fxaa: "on" }, levelValues: { epic: { renderScale: 0.5 }, low: { shadowEnabled: true, lensFlare: 2 } }, version: 2 }), "모르는 것이 섞여도 건다");
	checkEqual(unknownSettings.getLevel(), QualityLevel.medium, "모르는 단계는 그대로");
	checkJson(unknownSettings.toJson(), { level: "medium", values: { renderScale: 0.5 }, levelValues: { low: { shadowEnabled: true } } }, "아는 것만 걸림");
	checkEqual(warningList.length, 6, "모르는 키, 단계 둘, 항목 둘, 꼴 하나마다 경고");

	// 풀 수 없는 것은 아무것도 바꾸지 않고 거짓.
	warningList.length = 0;
	const serial = unknownSettings.getChangeSerial();
	check(!unknownSettings.applyJson("{ level: low }"), "풀 수 없는 글은 거짓");
	check(!unknownSettings.applyJson("[1, 2]"), "배열은 거짓");
	check(!unknownSettings.applyJson(null), "null 은 거짓");
	check(!unknownSettings.applyJson(42), "수는 거짓");
	checkEqual(unknownSettings.getChangeSerial(), serial, "거짓이면 바뀌지 않음");
	checkEqual(warningList.length, 4, "거짓마다 경고");

	// 알림은 applyJson 뒤에도 다음 dispatchChanges 에서 한 번.
	const notifySettings = new QualitySettings();
	let notifyCount = 0;
	notifySettings.addChangeListener(() => {
		++notifyCount;
	});
	notifySettings.applyJson(json);
	checkEqual(notifyCount, 0, "applyJson 자리에서 부르지 않음");
	notifySettings.dispatchChanges();
	checkEqual(notifyCount, 1, "applyJson 뒤 한 번");
}

// 기기 한도와 실제 값. (컨텍스트가 없으면 값 그대로, 흉내 컨텍스트로 줄이기)
{
	const noContextSettings = new QualitySettings(QualityLevel.ultra);
	checkEqual(noContextSettings.readDeviceLimits(), null, "컨텍스트 없으면 기기 한도 null");
	checkEqual(noContextSettings.readEffectiveValue(QualityItem.screenMsaaSampleCount), 8, "컨텍스트 없으면 값 그대로");

	const fakeContext = {
		MAX_SAMPLES: 1, MAX_TEXTURE_SIZE: 2, FRAMEBUFFER_BINDING: 3, TEXTURE_BINDING_2D: 4, TEXTURE_2D: 5, RGBA16F: 6, RGBA: 7, HALF_FLOAT: 8, FRAMEBUFFER: 9, COLOR_ATTACHMENT0: 10, FRAMEBUFFER_COMPLETE: 11, RENDERBUFFER: 12, SAMPLES: 13, RGB8: 14, RGBA8: 15, DEPTH24_STENCIL8: 16, DEPTH_COMPONENT24: 17,
		parameterCount: 0,
		getInternalformatParameter() {
			this.parameterCount++;
			return new Int32Array([4, 2]);
		},
		isContextLost() {
			return false;
		},
		getParameter(name) {
			this.parameterCount++;
			if (name === 1) {
				return 4;
			}
			if (name === 2) {
				return 2048;
			}
			if (name === 0x84FF) {
				return 4;
			}
			return null;
		},
		getExtension(name) {
			if (name === "EXT_texture_filter_anisotropic") {
				return { MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84FF };
			}
			return null;
		},
	};
	const limitedSettings = new QualitySettings(QualityLevel.ultra, null, fakeContext);
	const deviceLimits = limitedSettings.readDeviceLimits();
	checkJson(deviceLimits, { maximumSampleCount: 4, maximumAnisotropy: 4, maximumTextureSize: 2048, isFloatColorSupported: false }, "기기 한도");
	const parameterCount = fakeContext.parameterCount;
	checkEqual(limitedSettings.readDeviceLimits(), deviceLimits, "기기 한도는 한 번 읽어 쥠");
	checkEqual(fakeContext.parameterCount, parameterCount, "다시 읽지 않음");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.screenMsaaSampleCount), 4, "MSAA 8 → 기기 4");
	checkEqual(limitedSettings.getValue(QualityItem.screenMsaaSampleCount), 8, "getValue 는 항목 값 그대로");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.textureAnisotropy), 4, "이방성 8 → 기기 4");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.shadowResolution), 2048, "그림자 4096 → 기기 2048");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.hdr), false, "실수 판을 못 쓰면 hdr 거짓");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.bloomHighPrecision), false, "실수 판을 못 쓰면 블룸 정밀도 거짓");
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.renderScale), 1, "한도가 없는 항목은 그대로");
	limitedSettings.setValue(QualityItem.textureAnisotropy, 0);
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.textureAnisotropy), 0, "이방성 0 (텍스처마다) 그대로");
	limitedSettings.setValue(QualityItem.screenMsaaSampleCount, 2);
	checkEqual(limitedSettings.readEffectiveValue(QualityItem.screenMsaaSampleCount), 2, "MSAA 2 그대로");

	const lostContext = { isContextLost() {
		return true;
	} };
	checkEqual(new QualitySettings(QualityLevel.medium, null, lostContext).readDeviceLimits(), null, "잃은 컨텍스트면 null");
}

console.warn = originalWarn;
finish("qualitysettings");
