//==============================================================================
// 이진 FBX 의 노드 레코드를 글로 저장한(ASCII) FBX 로. (node 에서만, FBX SDK 가 적는 꼴)
//==============================================================================
const ARRAY_WIDTH = 12; // 한 줄에 적을 값의 수. (줄은 쉼표 앞에서 끊는다)

//==============================================================================
// 노드 목록을 파일로.
//==============================================================================
export function encodeTextFbx(topNodeList, version = 7400) {
	const headerText = `; FBX ${version / 1000} project file\n; ----------------------------------------------------\n\n`;
	const header = { name: "FBXHeaderExtension", properties: [], children: [{ name: "FBXVersion", properties: [{ type: "I", value: version }], children: [] }] };
	const nodeList = [header, ...topNodeList.filter((node) => node.name !== "FBXHeaderExtension")];
	return Buffer.from(headerText + nodeList.map((node) => `; ${node.name}: "x" {\n${writeNode(node, 0, "")}`).join("\n"));
}

function writeNode(node, depth, parentName) {
	const indent = "\t".repeat(depth);
	const [first] = node.properties;
	if (first !== undefined && Array.isArray(first.value)) {
		const lineList = [];
		for (let index = 0; index < first.value.length; index += ARRAY_WIDTH) {
			lineList.push(first.value.slice(index, index + ARRAY_WIDTH).map(writeNumber).join(","));
		}
		return `${indent}${node.name}: *${first.value.length} {\n${indent}\ta: ${lineList.join("\n,")}\n${indent}} \n`;
	}
	const isContent = node.name === "Content";
	const valueText = node.properties.map((property, index) => writeValue(property, parentName === "Objects" && index === 1)).join(isContent ? "" : ", ");
	const childText = node.children.map((child) => writeNode(child, depth + 1, node.name)).join("");
	// 자식을 가질 수 있는 노드는 비어 있어도 괄호를 적는다.
	const isBlock = node.children.length > 0 || node.properties.length === 0 || parentName === "Objects";
	return `${indent}${node.name}: ${valueText}${isBlock && !isContent ? ` {\n${childText}${indent}}` : ""}\n`;
}

function writeValue(property, isObjectName) {
	switch (property.type) {
		case "S": {
			const [name, kind] = property.value.split("\u0000\u0001");
			const text = isObjectName && kind !== undefined ? `${kind}::${name}` : property.value;
			return `"${text.replaceAll("\"", "&quot;").replaceAll("\r", "&cr;").replaceAll("\n", "&lf;")}"`;
		}
		case "R": {
			// 그림은 쉼표 다음에 잘라 적는다.
			const text = Buffer.from(property.value).toString("base64");
			const partList = text.match(/.{1,60}/g) ?? [];
			return `,\n${partList.map((part) => `"${part}"`).join(",\n")}`;
		}
		case "C":
			return property.value ? "T" : "F";
		default:
			return writeNumber(property.value);
	}
}

function writeNumber(value) {
	return Object.is(value, -0) ? "-0.0" : `${value}`;
}
