//==============================================================================
// 멀티샘플 표본 수 고르기. (RenderTarget, 화면 판 ScreenFramebuffer, 품질 설정의 실제 값이 같이 쓴다, 러스트 판 core/samplecount.rs)
// - 청한 수보다 크거나 같은 받는 수 가운데 가장 작은 것을 고르고, 그런 것이 없으면 가장 큰 받는 수를 고른다.
//   GL 의 renderbufferStorageMultisample 이 RENDERBUFFER_SAMPLES 를 정하는 규칙(OpenGL ES 3.0.6 의 4.4.2.1 절, 청한 수 이상인 가장 작은 받는 수)과 같다.
// - 2 보다 작게 청하면 멀티샘플 없음(0)이다.
//==============================================================================
const System = globalThis;


//==============================================================================
// 받는 수 목록에서 표본 수 고르기. (GL 을 부르지 않는다)
//==============================================================================
/**
 * @param { number } requestedSampleCount 청한 표본 수.
 * @param { Array<number> | Int32Array } supportedSampleCountList 받는 표본 수 목록. (차례는 상관없다)
 * @returns { number } 지을 표본 수. (청한 수나 고른 수가 2 보다 작으면 0)
 */
export function chooseSampleCount(requestedSampleCount, supportedSampleCountList) {
	if (!(requestedSampleCount >= 2)) {
		return 0;
	}
	let smallestSampleCount = 0;
	let largestSampleCount = 0;
	for (const supportedSampleCount of supportedSampleCountList) {
		if (supportedSampleCount >= requestedSampleCount && (smallestSampleCount === 0 || supportedSampleCount < smallestSampleCount)) {
			smallestSampleCount = supportedSampleCount;
		}
		if (supportedSampleCount > largestSampleCount) {
			largestSampleCount = supportedSampleCount;
		}
	}
	const sampleCount = smallestSampleCount !== 0 ? smallestSampleCount : largestSampleCount;
	return sampleCount >= 2 ? sampleCount : 0;
}

//==============================================================================
// 렌더버퍼 포맷들이 모두 받는 표본 수 목록 읽기. (한 프레임버퍼의 어태치먼트는 표본 수가 같아야 완성된다)
// - MAX_SAMPLES 를 넘는 수는 뺀다.
// - 크롬은 물을 때마다 GPU 프로세스를 기다리므로 프레임마다 부르는 쪽은 읽은 것을 쥐어 둔다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext 물을 컨텍스트.
 * @param { Array<number> } internalFormatList 같이 쓸 렌더버퍼 내부 포맷 목록.
 * @returns { Array<number> } 받는 표본 수 목록. (컨텍스트를 잃었거나 모두 받는 수가 없으면 빈 목록)
 */
export function readSupportedSampleCountList(webGL2RenderingContext, internalFormatList) {
	const maximumSampleCount = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_SAMPLES);
	let commonSampleCountList = null;
	for (const internalFormat of internalFormatList) {
		const formatSampleCountList = System.Array.from(webGL2RenderingContext.getInternalformatParameter(webGL2RenderingContext.RENDERBUFFER, internalFormat, webGL2RenderingContext.SAMPLES) ?? []);
		commonSampleCountList = (commonSampleCountList ?? formatSampleCountList).filter((sampleCount) => sampleCount <= maximumSampleCount && formatSampleCountList.includes(sampleCount));
	}
	return commonSampleCountList ?? [];
}
