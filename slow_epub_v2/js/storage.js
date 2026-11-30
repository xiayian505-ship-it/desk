/* Store entire editable projects locally. No data is sent to a server. */
(function () {
    "use strict";

    const database_name = "slow_epub_v2_projects";
    const store_name = "books";
    const settings_store = "settings";
    let database_promise = null;

    function open_database() {
        if (database_promise) {
            return database_promise;
        }

        database_promise = new Promise((resolve, reject) => {
            const request = indexedDB.open(database_name, 2);

            request.onupgradeneeded = () => {
                if (!request.result.objectStoreNames.contains(settings_store)) {
                    request.result.createObjectStore(settings_store);
                }
                if (!request.result.objectStoreNames.contains(store_name)) {
                    request.result.createObjectStore(store_name, { keyPath: "id" });
                }
            };

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        }).catch((error) => {
            database_promise = null;
            throw error;
        });

        return database_promise;
    }

    async function run_request(mode, execute, store_id = store_name) {
        const database = await open_database();

        return new Promise((resolve, reject) => {
            const transaction = database.transaction(store_id, mode);
            const object_store = transaction.objectStore(store_id);
            let result;

            try {
                result = execute(object_store);
            } catch (error) {
                transaction.abort();
                reject(error);
                return;
            }

            transaction.oncomplete = () => resolve(result?.result);
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error);
        });
    }

    async function save_book(book) {
        await run_request("readwrite", (store) => store.put(book));
    }

    function get_book(id) {
        return run_request("readonly", (store) => store.get(id));
    }

    function get_all_books() {
        return run_request("readonly", (store) => store.getAll());
    }

    async function delete_book(id) {
        await run_request("readwrite", (store) => store.delete(id));
    }

    // Replace the library in a single IndexedDB transaction.
    async function replace_books(books) {
        await run_request("readwrite", (store) => {
            store.clear();
            for (const book of books) {
                store.put(book);
            }
        });
    }

    function get_settings() {
        return run_request("readonly", (store) => store.get("library"), settings_store);
    }

    function save_settings(settings) {
        return run_request("readwrite", (store) => store.put(settings, "library"), settings_store);
    }

    async function replace_library(books, settings) {
        const database = await open_database();
        return new Promise((resolve, reject) => {
            const transaction = database.transaction([store_name, settings_store], "readwrite");
            transaction.oncomplete = resolve;
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error || new Error("還原交易取消"));
            try {
                const store = transaction.objectStore(store_name);
                store.clear();
                for (const book of books) {
                    store.put(book);
                }
                transaction.objectStore(settings_store).put(settings, "library");
            } catch (error) {
                transaction.abort();
                reject(error);
            }
        });
    }

    window.SlowProjectStorage = {
        get_settings,
        save_settings,
        replace_library,
        replace_books,
        open_database,
        save_book,
        get_book,
        get_all_books,
        delete_book
    };
}());
