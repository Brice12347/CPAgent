# Reading real tax forms with Azure

The documents service reads forms with a stand-in that knows only the sample files, or with Azure AI Document Intelligence. This page sets up Azure for local development.

**Made-up forms only.** No real client document may go to Azure until the items in `docs/COMPLIANCE.md` are met: contract terms, U.S.-only processing and the client's consent. A student or college subscription can never be used for real clients.

## Set up

1. In the Azure portal, create a **Document Intelligence** resource in a U.S. region. The free tier (F0) is enough: it reads the first two pages of a file, up to 4 MB.
2. Create `.dev/azure.env` (ignored by git) with these lines, each on a line of its own:

   ```
   DOCUMENTS_READER=azure
   AZURE_DOCUMENT_ENDPOINT=https://<your resource>.cognitiveservices.azure.com/
   AZURE_DOCUMENT_KEY=<key 1, from "Keys and Endpoint">
   ```

3. Restart `npm run dev`.

To go back to the stand-in, remove the first line and restart. With Azure on, the files in `.dev/sample-forms` are not recognized, because they only look like forms to the stand-in. Use filled-in blank forms from irs.gov, for the right tax year.

## What happens to a file

- The file goes to the resource's region, and only after the client's consent has been checked again.
- The service keeps the values of the boxes it knows. SSNs, taxpayer ids and account numbers are dropped, and only "one was on the form" is kept.
- The file and the result are deleted at Azure as soon as they have been read. If that fails, or if it is not certain that Azure got the file, the log says `result_not_deleted`, and Azure deletes them itself within 24 hours. Only if the service is killed in the middle of reading is there no such line.
- On the free tier, a form takes about 10 to 40 seconds, because only one request a second is allowed and Azure sometimes asks to wait.
- On the free tier, a form after the second page is not read, and nothing says so.

## If a key gets out

In the portal, under "Keys and Endpoint", choose **Regenerate Key 1**, put the new key in `.dev/azure.env`, and restart.
