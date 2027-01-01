//==============================================================================
// 라이트맵을 굽는 웹 워커. (lightbaker.wasm 하나를 들고 lightbakejob.js 가 시키는 함수를 부른다)
// - 묶음에는 글로 들어가고(build.mjs 의 .worker.js), lightbakejob.js 가 그 글로 워커를 띄운다. 그래서 다른 모듈을 부르지 않는다. (file:// 로 연 한 파일에서도 돈다)
// - 받는 것: { module } 으로 시작하고, 뒤로는 { id, name, byteList, numberList }. 함수는 lightbaker_<name>(바이트마다 자리와 길이, 이어서 수들) 이다.
// - 보내는 것: { id, output } 이나 { id, errorText, hasDetail }. (hasDetail 은 errorText 가 { file, text } 의 JSON 인 것)
//==============================================================================
const System = globalThis;
let baker = null; // wasm 이 내보낸 것.

//==============================================================================
// 바이트를 wasm 의 자리로 옮기기. (옮긴 자리는 받은 함수가 거둔다)
//==============================================================================
function writeBytes(bytes) {
	const pointer = baker.lightbaker_allocate(bytes.length) >>> 0;
	new System.Uint8Array(baker.memory.buffer, pointer, bytes.length).set(bytes);
	return [pointer, bytes.length];
}

System.onmessage = async ({ data }) => {
	const { id, module, name, byteList, numberList } = data;
	try {
		if (module !== undefined) {
			baker = (await System.WebAssembly.instantiate(module, {})).exports;
			System.postMessage({ id: id, output: null });
			return;
		}
		const result = baker["lightbaker_" + name](...byteList.flatMap(writeBytes), ...numberList);
		const output = new System.Uint8Array(baker.memory.buffer, baker.lightbaker_get_output_pointer() >>> 0, baker.lightbaker_get_output_length() >>> 0).slice();
		if (result === 0) {
			System.postMessage({ id: id, errorText: new System.TextDecoder().decode(output), hasDetail: true });
			return;
		}
		System.postMessage({ id: id, output: output, memoryByteLength: baker.memory.buffer.byteLength }, [output.buffer]);
	}
	catch (error) {
		System.postMessage({ id: id, errorText: error.message, hasDetail: false });
	}
};
