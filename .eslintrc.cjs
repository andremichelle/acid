/** @type {import("eslint").Linter.Config} */
module.exports = {
    root: true,
    env: {browser: true, es2022: true},
    parser: "@typescript-eslint/parser",
    extends: ["eslint:recommended", "plugin:@typescript-eslint/recommended", "prettier"],
    plugins: ["@typescript-eslint"],
    parserOptions: {sourceType: "module", ecmaVersion: 2022},
    rules: {
        "@typescript-eslint/no-namespace": "off",
        "@typescript-eslint/no-non-null-assertion": "off",
        "@typescript-eslint/no-unused-vars": ["warn", {argsIgnorePattern: "^_", varsIgnorePattern: "^createElement$"}],
        "no-unused-vars": "off",
        "no-restricted-imports": ["error", {
            patterns: [{group: ["@opendaw/*/src/**"], message: "Use the package exports."}]
        }]
    }
}
