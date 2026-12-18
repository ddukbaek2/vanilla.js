//==============================================================================
// 그래픽 품질 정하기 시험. (node tests/misc/graphicsqualitygovernor.test.mjs)
// - 품질 단계 짝: setQualityLevels, getNormalQualityLevel, getLiteQualityLevel, applyQualityLevel.
// - 단계 짝을 주지 않으면 건드리지 않고, 덮어쓴 항목은 그대로 두며, 자동 조절은 update 를 부를 때만 돈다.
// - 러스트 판 짝: src/misc/graphicsqualitygovernor.rs 의 시험이 같은 기대값을 본다.
//==============================================================================
import * as Vanilla from "../../import.js";
import { check, checkEqual, finish } from "../testcheck.mjs";

const { GraphicsQualityGovernor, GraphicsQuality, QualitySettings, QualityLevel, QualityItem } = Vanilla;

const warningList = [];
const originalWarn = console.warn;
console.warn = (...argumentList) => {
	warningList.push(argumentList.map((argument) => String(argument)).join(" "));
};

// 단계 짝을 주지 않으면 건드리지 않는다.
{
	const governor = new GraphicsQualityGovernor();
	const qualitySettings = new QualitySettings();
	checkEqual(governor.getNormalQualityLevel(), null, "보통 단계 처음 null");
	checkEqual(governor.getLiteQualityLevel(), null, "가벼운 단계 처음 null");
	governor.setLiteOverride(true);
	checkEqual(governor.applyQualityLevel(qualitySettings), false, "단계 짝 없으면 걸지 않음");
	checkEqual(qualitySettings.getLevel(), QualityLevel.medium, "단계 그대로");
}

// 가벼운 길에 따라 단계를 걸고, 같으면 걸지 않는다.
{
	const governor = new GraphicsQualityGovernor();
	const qualitySettings = new QualitySettings();
	governor.setQualityLevels(QualityLevel.high, QualityLevel.low);
	checkEqual(governor.getNormalQualityLevel(), QualityLevel.high, "보통 단계");
	checkEqual(governor.getLiteQualityLevel(), QualityLevel.low, "가벼운 단계");
	governor.setQuality(GraphicsQuality.high);
	checkEqual(governor.applyQualityLevel(qualitySettings), true, "보통 길 단계 걸음");
	checkEqual(qualitySettings.getLevel(), QualityLevel.high, "높음");
	checkEqual(governor.applyQualityLevel(qualitySettings), false, "같으면 걸지 않음");
	governor.setLiteOverride(true);
	checkEqual(governor.applyQualityLevel(qualitySettings), true, "가벼운 길 단계 걸음");
	checkEqual(qualitySettings.getLevel(), QualityLevel.low, "낮음");
	governor.setLiteOverride(false);
	checkEqual(governor.applyQualityLevel(qualitySettings), true, "다시 보통 길");
	checkEqual(qualitySettings.getLevel(), QualityLevel.high, "다시 높음");
}

// 자동으로 처지는 기기를 재면 가벼운 길로 가고 단계가 내려간다. (update 를 부를 때만)
{
	const governor = new GraphicsQualityGovernor();
	const qualitySettings = new QualitySettings();
	governor.setQualityLevels(QualityLevel.ultra, QualityLevel.low);
	governor.getFrameProbe().setSeconds(0.5, 1);
	checkEqual(governor.applyQualityLevel(qualitySettings), true, "자동, 아직 재기 전은 보통 길");
	checkEqual(qualitySettings.getLevel(), QualityLevel.ultra, "최고");
	for (let frame = 0; frame < 120; ++frame) {
		governor.update(1 / 20, 60);
	}
	check(governor.isLite(), "처지는 기기로 재서 가벼운 길");
	checkEqual(governor.applyQualityLevel(qualitySettings), true, "가벼운 길로 단계를 내림");
	checkEqual(qualitySettings.getLevel(), QualityLevel.low, "낮음으로 내림");
}

// 덮어쓴 항목은 건드리지 않고, 모르는 단계는 무시한다.
{
	const governor = new GraphicsQualityGovernor();
	const qualitySettings = new QualitySettings();
	qualitySettings.setValue(QualityItem.renderScale, 0.5);
	governor.setQualityLevels(QualityLevel.high, QualityLevel.low);
	governor.setLiteOverride(true);
	governor.applyQualityLevel(qualitySettings);
	checkEqual(qualitySettings.getValue(QualityItem.renderScale), 0.5, "덮어쓴 항목 그대로");
	checkEqual(qualitySettings.getValue(QualityItem.shadowEnabled), false, "나머지는 낮음 값");
	governor.setQualityLevels("nothing", QualityLevel.low);
	checkEqual(governor.getNormalQualityLevel(), QualityLevel.high, "모르는 단계는 무시");
	checkEqual(warningList.length, 1, "경고 한 번");
}

console.warn = originalWarn;
finish("graphicsqualitygovernor");
