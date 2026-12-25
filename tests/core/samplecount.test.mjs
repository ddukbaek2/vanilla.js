//==============================================================================
// 멀티샘플 표본 수 고르기의 시험. (node tests/core/samplecount.test.mjs)
// - 받는 수 목록과 청한 수를 넣어 고르는 표는 러스트 판 src/core/samplecount.rs 의 시험과 같은 값이다.
// - 흉내 컨텍스트로 포맷마다 받는 수가 다를 때와, 4 만 받는 기기에서 RenderTarget, 화면 판, 품질 설정의 실제 값이 모두 4 인지 본다.
//==============================================================================
import { check, checkEqual, checkJson, finish } from "../testcheck.mjs";
import { chooseSampleCount, readSupportedSampleCountList } from "../../src/core/graphic/samplecount.js";
import { ScreenFramebuffer } from "../../src/core/graphic/screenframebuffer.js";
import { QualityItem, QualityLevel, QualitySettings } from "../../src/core/qualitysettings.js";
import { RenderTarget } from "../../src/graphics3d/rendertarget.js";

// 고르는 표. (청한 수 0, 1, 2, 3, 4, 8, 32)
const requestedSampleCountList = [0, 1, 2, 3, 4, 8, 32];
const choiceTable = [
	{ supported: [4], expected: [0, 0, 4, 4, 4, 4, 4] },
	{ supported: [8, 4, 2, 1], expected: [0, 0, 2, 4, 4, 8, 8] },
	{ supported: [], expected: [0, 0, 0, 0, 0, 0, 0] },
	{ supported: [16, 4], expected: [0, 0, 4, 4, 4, 16, 16] },
	{ supported: [1], expected: [0, 0, 0, 0, 0, 0, 0] },
	{ supported: [2, 8, 4], expected: [0, 0, 2, 4, 4, 8, 8] },
];
for (const { supported, expected } of choiceTable) {
	checkJson(requestedSampleCountList.map((requestedSampleCount) => chooseSampleCount(requestedSampleCount, supported)), expected, "받는 수 [" + supported + "]");
	checkJson(requestedSampleCountList.map((requestedSampleCount) => chooseSampleCount(requestedSampleCount, new Int32Array(supported))), expected, "받는 수 Int32Array [" + supported + "]");
}

//==============================================================================
// 렌더버퍼 표본 수만 흉내 내는 컨텍스트. (상수는 이름 그대로 글이고, 그 밖의 함수는 빈 객체나 완성을 돌려준다)
//==============================================================================
function createFakeContext(maximumSampleCount, formatSampleCountTable) {
	const storageList = [];
	let queryCount = 0;
	const methodTable = {
		getParameter: (name) => name === "MAX_SAMPLES" ? maximumSampleCount : name === "COLOR_WRITEMASK" ? [true, true, true, true] : null,
		getInternalformatParameter: (target, internalFormat, name) => {
			queryCount++;
			return target === "RENDERBUFFER" && name === "SAMPLES" && formatSampleCountTable !== null ? new Int32Array(formatSampleCountTable[internalFormat] ?? formatSampleCountTable.other) : null;
		},
		renderbufferStorageMultisample: (target, sampleCount, internalFormat) => {
			storageList.push([internalFormat, sampleCount]);
		},
		getRenderbufferParameter: () => storageList.length > 0 ? storageList[storageList.length - 1][1] : 0,
		checkFramebufferStatus: () => "FRAMEBUFFER_COMPLETE",
		getFramebufferAttachmentParameter: () => 0,
		getExtension: () => null,
		isContextLost: () => false,
	};
	const context = new Proxy({}, {
		get: (target, name) => {
			if (name in methodTable) {
				return methodTable[name];
			}
			return typeof name === "string" && /^[a-z]/.test(name) ? () => ({}) : name;
		},
	});
	return { context, storageList, readQueryCount: () => queryCount };
}

// 포맷마다 받는 수가 다르면 모두 받는 수에서만 고르고, MAX_SAMPLES 를 넘는 수는 뺀다.
{
	const { context } = createFakeContext(8, { RGBA8: [16, 8, 4, 2], DEPTH_COMPONENT24: [8, 4], RGBA16F: [2], other: [4] });
	checkJson(readSupportedSampleCountList(context, ["RGBA8"]), [8, 4, 2], "MAX_SAMPLES 를 넘는 수를 뺌");
	checkJson(readSupportedSampleCountList(context, ["RGBA8", "DEPTH_COMPONENT24"]), [8, 4], "두 포맷이 모두 받는 수");
	checkJson(readSupportedSampleCountList(context, ["RGBA16F", "DEPTH_COMPONENT24"]), [], "같이 받는 수가 없음");
	checkJson(readSupportedSampleCountList(context, []), [], "포맷 없음");
	checkJson(readSupportedSampleCountList(createFakeContext(null, null).context, ["RGBA8"]), [], "잃은 컨텍스트는 null 을 돌려준다");
}

// 4 만 받는 기기. (렌더 타깃, 화면 판, 품질 설정의 실제 값이 같은 수)
for (const [requestedSampleCount, expectedSampleCount] of [[0, 0], [1, 0], [2, 4], [4, 4], [8, 4]]) {
	const caseName = "4 만 받는 기기에서 " + requestedSampleCount;
	const { context, storageList, readQueryCount } = createFakeContext(4, { other: [4] });
	const renderTarget = new RenderTarget(context, 16, 16, true, { sampleCount: requestedSampleCount, useDepthTexture: true });
	checkEqual(renderTarget.getSampleCount(), expectedSampleCount, caseName + ": 렌더 타깃");
	checkJson(storageList, expectedSampleCount === 0 ? [] : [["RGBA8", expectedSampleCount], ["DEPTH_COMPONENT24", expectedSampleCount]], caseName + ": 렌더 타깃이 지은 렌더버퍼");
	storageList.length = 0;
	const webGLStateCache = new Proxy({}, { get: () => () => null });
	const screenFramebuffer = new ScreenFramebuffer(context, webGLStateCache, false);
	screenFramebuffer.setRequestedSampleCount(requestedSampleCount);
	screenFramebuffer.beginFrame(16, 16);
	const queryCount = readQueryCount();
	screenFramebuffer.beginFrame(16, 16);
	checkEqual(screenFramebuffer.getSampleCount(), expectedSampleCount, caseName + ": 화면 판");
	checkEqual(storageList.length, expectedSampleCount === 0 ? 0 : 2, caseName + ": 화면 판을 프레임마다 다시 짓지 않음");
	checkEqual(readQueryCount(), queryCount, caseName + ": 받는 수를 프레임마다 다시 묻지 않음");
	const qualitySettings = new QualitySettings(QualityLevel.medium, null, context);
	qualitySettings.setValue(QualityItem.screenMsaaSampleCount, requestedSampleCount);
	qualitySettings.setValue(QualityItem.postProcessMsaaSampleCount, requestedSampleCount);
	checkEqual(qualitySettings.readEffectiveValue(QualityItem.screenMsaaSampleCount), chooseSampleCount(qualitySettings.getValue(QualityItem.screenMsaaSampleCount), [4]), caseName + ": 화면 MSAA 실제 값");
	checkEqual(qualitySettings.readEffectiveValue(QualityItem.postProcessMsaaSampleCount), chooseSampleCount(qualitySettings.getValue(QualityItem.postProcessMsaaSampleCount), [4]), caseName + ": 후처리 MSAA 실제 값");
}
check(true, "끝까지 돌았음");

finish("samplecount");
