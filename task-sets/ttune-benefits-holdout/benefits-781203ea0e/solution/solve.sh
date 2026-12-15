#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 3913.7,
    "eligible": true
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Kiara",
      "Luis",
      "Malik",
      "Yesenia",
      "Xavier"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "lease_rent_page",
      "member": null
    }
  ],
  "snap": {
    "eligible": "unknown",
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Yesenia",
      "Xavier"
    ],
    "unknown_members": []
  }
}
EOF
